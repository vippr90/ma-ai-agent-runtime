import { PolicyDeniedError, StepLimitError } from "./errors.js";
import { validateToolInput } from "./tool-registry.js";

const now = () => new Date().toISOString();

export class AgentRuntime {
  #pending = new Map();

  constructor({ tools, policy, maxSteps = 8, onEvent = () => {} }) {
    if (!tools || !policy) throw new TypeError("tools and policy are required");
    if (!Number.isInteger(maxSteps) || maxSteps < 1) throw new TypeError("maxSteps must be a positive integer");
    this.tools = tools;
    this.policy = policy;
    this.maxSteps = maxSteps;
    this.onEvent = onEvent;
  }

  async run({ taskId, steps } = {}) {
    if (!taskId || typeof taskId !== "string") throw new TypeError("taskId is required");
    if (!Array.isArray(steps)) throw new TypeError("steps must be an array");
    if (steps.some(step => !step || typeof step !== "object" || Array.isArray(step) || typeof step.tool !== "string" || !step.tool.trim())) {
      throw new TypeError("each step must identify a registered tool");
    }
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
      const input = step.input ?? {};
      const validation = validateToolInput(tool.inputSchema, input);
      if (!validation.valid) {
        this.#pending.delete(state.taskId);
        this.#emit(state, { type: "tool.input_rejected", step: index + 1, tool: tool.name, reason: validation.error });
        this.#emit(state, { type: "task.failed", step: index + 1 });
        return {
          status: "failed",
          taskId: state.taskId,
          results: [...state.results],
          audit: [...state.audit],
          error: { name: "ToolInputValidationError", code: "TOOL_INPUT_INVALID", message: validation.error }
        };
      }
      const decision = this.policy.evaluate(tool, { taskId: state.taskId, approval });
      this.#emit(state, {
        type: "policy.evaluated",
        step: index + 1,
        tool: tool.name,
        decision: decision.decision,
        reason: decision.reason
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
        const output = await tool.execute(input, { taskId: state.taskId, step: index + 1 });
        state.results.push({ step: index + 1, tool: tool.name, output });
        this.#emit(state, { type: "tool.completed", step: index + 1, tool: tool.name });
        state.index += 1;
        // Approval is deliberately single-use: it cannot authorize later steps.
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
