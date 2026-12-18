import { PolicyDeniedError, StepLimitError } from "./errors.js";
import { normalizePolicyDecision } from "./policy-provider.js";

const now = () => new Date().toISOString();

export class AgentRuntime {
  #pending = new Map();

  constructor({ tools, policy, policyProvider, maxSteps = 8, policyTimeoutMs = 5000, onEvent = () => {} }) {
    const selectedPolicy = policyProvider ?? policy;
    if (!tools || !selectedPolicy || typeof selectedPolicy.evaluate !== "function") {
      throw new TypeError("tools and policyProvider.evaluate(tool, context) are required");
    }
    if (policy && policyProvider) throw new TypeError("Provide either policy or policyProvider, not both");
    if (!Number.isInteger(maxSteps) || maxSteps < 1) throw new TypeError("maxSteps must be a positive integer");
    if (!Number.isInteger(policyTimeoutMs) || policyTimeoutMs < 1) throw new TypeError("policyTimeoutMs must be a positive integer");
    this.tools = tools;
    this.policy = selectedPolicy;
    this.maxSteps = maxSteps;
    this.policyTimeoutMs = policyTimeoutMs;
    this.onEvent = onEvent;
  }

  async run({ taskId, steps } = {}) {
    if (!taskId || typeof taskId !== "string") throw new TypeError("taskId is required");
    if (!Array.isArray(steps)) throw new TypeError("steps must be an array");
    if (steps.length > this.maxSteps) throw new StepLimitError(this.maxSteps);
    if (this.#pending.has(taskId)) throw new TypeError(`Task already awaits approval: ${taskId}`);

    const state = { taskId, steps, index: 0, results: [], audit: [] };
    this.#emit(state, { type: "task.started", stepCount: steps.length });
    return this.#continue(state);
  }

  async resume(taskId, approval) {
    const state = this.#pending.get(taskId);
    if (!state) throw new TypeError(`No task is awaiting approval: ${taskId}`);
    return this.#continue(state, approval);
  }

  cancel(taskId) {
    const state = this.#pending.get(taskId);
    if (!state) return false;
    this.#pending.delete(taskId);
    this.#emit(state, { type: "task.cancelled", step: state.index + 1 });
    return true;
  }

  #emit(state, event) {
    const record = Object.freeze({ timestamp: now(), taskId: state.taskId, ...event });
    state.audit.push(record);
    this.onEvent(record);
  }

  async #continue(state, approval) {
    while (state.index < state.steps.length) {
      const index = state.index;
      const step = state.steps[index];
      const tool = this.tools.get(step.tool);
      // Never expose the executable tool object to a policy provider.
      const policyTool = Object.freeze({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
        tags: Object.freeze([...tool.tags])
      });
      let decision;

      try {
        const controller = new AbortController();
        let timeoutId;
        try {
          const timeout = new Promise((_, reject) => {
            timeoutId = setTimeout(() => {
              controller.abort();
              reject(new Error("Policy evaluation timed out"));
            }, this.policyTimeoutMs);
          });
          const evaluation = Promise.resolve().then(() =>
            this.policy.evaluate(policyTool, { taskId: state.taskId, approval, signal: controller.signal })
          );
          decision = normalizePolicyDecision(await Promise.race([evaluation, timeout]));
        } finally {
          clearTimeout(timeoutId);
        }
      } catch (error) {
        this.#pending.delete(state.taskId);
        const reason = "Policy evaluation failed closed";
        this.#emit(state, {
          type: "policy.evaluated",
          step: index + 1,
          tool: tool.name,
          decision: "deny",
          reason,
          policyError: { name: error?.name ?? "Error" }
        });
        this.#emit(state, { type: "task.denied", step: index + 1, tool: tool.name, reason });
        throw new PolicyDeniedError(tool.name, reason);
      }

      this.#emit(state, {
        type: "policy.evaluated",
        step: index + 1,
        tool: tool.name,
        decision: decision.decision,
        reason: decision.reason,
        ...(decision.policyVersion === undefined ? {} : { policyVersion: decision.policyVersion })
      });

      if (decision.decision === "confirm") {
        this.#pending.set(state.taskId, state);
        this.#emit(state, { type: "task.awaiting_approval", step: index + 1, tool: tool.name });
        return {
          status: "awaiting_approval",
          taskId: state.taskId,
          results: [...state.results],
          audit: [...state.audit],
          pending: { step: index + 1, tool: tool.name, reason: decision.reason }
        };
      }
      if (decision.decision !== "allow") {
        this.#pending.delete(state.taskId);
        this.#emit(state, { type: "task.denied", step: index + 1, tool: tool.name, reason: decision.reason });
        throw new PolicyDeniedError(tool.name, decision.reason);
      }

      this.#emit(state, { type: "tool.started", step: index + 1, tool: tool.name });
      try {
        const output = await tool.execute(step.input ?? {}, { taskId: state.taskId, step: index + 1 });
        state.results.push({ step: index + 1, tool: tool.name, output });
        this.#emit(state, { type: "tool.completed", step: index + 1, tool: tool.name });
        state.index += 1;
        approval = undefined;
      } catch (error) {
        this.#pending.delete(state.taskId);
        this.#emit(state, { type: "tool.failed", step: index + 1, tool: tool.name, error: error.message });
        this.#emit(state, { type: "task.failed", step: index + 1 });
        return {
          status: "failed",
          taskId: state.taskId,
          results: [...state.results],
          audit: [...state.audit],
          error: { name: error.name, message: error.message }
        };
      }
    }

    this.#pending.delete(state.taskId);
    this.#emit(state, { type: "task.completed", resultCount: state.results.length });
    return {
      status: "completed",
      taskId: state.taskId,
      results: [...state.results],
      audit: [...state.audit]
    };
  }
}
