import { PolicyDeniedError, StepLimitError } from "./errors.js";
import { canonicalJson, sha256Hex } from "./json.js";

const now = () => new Date().toISOString();
async function inputDigest(input) {
  return sha256Hex(canonicalJson(input ?? {}));
}

export class AgentRuntime {
  #pending = new Map();
  #running = new Set();
  #controllers = new Map();

  constructor({ tools, policy, maxSteps = 8, onEvent = () => {}, verifyApproval = async () => false, authorizeTool = async () => false, workerRole = null }) {
    if (!tools || !policy) throw new TypeError("tools and policy are required");
    if (!Number.isInteger(maxSteps) || maxSteps < 1) throw new TypeError("maxSteps must be a positive integer");
    if (typeof verifyApproval !== "function") throw new TypeError("verifyApproval must be a function");
    if (typeof authorizeTool !== "function") throw new TypeError("authorizeTool must be a function");
    if (workerRole !== null && (typeof workerRole !== "string" || !/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(workerRole))) throw new TypeError("workerRole must be a valid role identifier");
    this.tools = tools;
    this.policy = policy;
    this.maxSteps = maxSteps;
    this.onEvent = onEvent;
    // The verifier must authenticate and atomically consume a persisted, unexpired approval.
    // Default-deny prevents caller-supplied { approved: true } objects from authorizing tools.
    this.verifyApproval = verifyApproval;
    // Skill-originated tool calls require a separate, host-owned capability decision.
    this.authorizeTool = authorizeTool;
    this.workerRole = workerRole;
  }

  async run({ taskId, steps, signal } = {}) {
    if (!taskId || typeof taskId !== "string") throw new TypeError("taskId is required");
    if (!Array.isArray(steps)) throw new TypeError("steps must be an array");
    if (signal !== undefined && (!signal || typeof signal.addEventListener !== "function" || typeof signal.aborted !== "boolean")) {
      throw new TypeError("signal must be an AbortSignal");
    }
    if (signal?.aborted) throw new DOMException("Task aborted", "AbortError");
    if (steps.length > this.maxSteps) throw new StepLimitError(this.maxSteps);
    if (this.#pending.has(taskId) || this.#running.has(taskId)) {
      throw new TypeError(`Task is already active: ${taskId}`);
    }
    const plan = structuredClone(steps);
    // Resolve the complete plan before the first side effect, so a late missing tool
    // cannot leave a partially executed task.
    for (let index = 0; index < plan.length; index += 1) {
      const step = plan[index];
      if (!step || typeof step !== "object" || Array.isArray(step) ||
          typeof step.tool !== "string" || step.tool.length === 0) {
        throw new TypeError(`Invalid step at position ${index + 1}: a tool name is required`);
      }
      this.tools.get(step.tool);
    }
    const controller = new AbortController();
    const relayAbort = () => controller.abort(signal?.reason);
    signal?.addEventListener("abort", relayAbort, { once: true });
    const state = { taskId, steps: plan, index: 0, results: [], audit: [], signal: controller.signal };
    this.#controllers.set(taskId, controller);
    this.#running.add(taskId);
    try {
      this.#emit(state, { type: "task.started", stepCount: steps.length });
      return await this.#continue(state);
    } finally {
      signal?.removeEventListener("abort", relayAbort);
      this.#controllers.delete(taskId);
      this.#running.delete(taskId);
    }
  }

  async resume(taskId, approval) {
    const state = this.#pending.get(taskId);
    if (!state) throw new TypeError(`No task is awaiting approval: ${taskId}`);
    if (this.#running.has(taskId)) throw new TypeError(`Task is already active: ${taskId}`);
    const controller = new AbortController();
    state.signal = controller.signal;
    this.#controllers.set(taskId, controller);
    this.#running.add(taskId);
    try {
      return await this.#continue(state, approval);
    } finally {
      this.#controllers.delete(taskId);
      this.#running.delete(taskId);
    }
  }

  cancel(taskId) {
    const controller = this.#controllers.get(taskId);
    if (controller && !controller.signal.aborted) {
      controller.abort(new DOMException("Task cancelled", "AbortError"));
      return true;
    }
    const state = this.#pending.get(taskId);
    if (!state || this.#running.has(taskId)) return false;
    this.#pending.delete(taskId);
    this.#emit(state, { type: "task.cancelled", step: state.index + 1 });
    return true;
  }

  #emit(state, event) {
    const record = Object.freeze({ timestamp: now(), taskId: state.taskId, ...event });
    state.audit.push(record);
    // Event observers are best-effort integrations: their failures must not
    // interrupt policy decisions, tool execution, or task-state transitions.
    try {
      const observerResult = this.onEvent(record);
      if (observerResult && typeof observerResult.then === "function") {
        // Do not await observers: telemetry must not add latency to task execution.
        void Promise.resolve(observerResult).catch(() => {});
      }
    } catch {
      // The in-memory audit record remains available in the task result.
    }
  }

  async #continue(state, approval) {
    while (state.index < state.steps.length) {
      const index = state.index;
      const step = state.steps[index];
      const tool = this.tools.get(step.tool);
      if (step.skillId !== undefined) {
        let authorized = false;
        try {
          authorized = await this.authorizeTool({
            skillId: step.skillId, toolName: tool.name, workerRole: this.workerRole,
            taskId: state.taskId, step: index + 1,
            input: structuredClone(step.input ?? {})
          }) === true;
        } catch {
          authorized = false;
        }
        if (!authorized) {
          this.#pending.delete(state.taskId);
          this.#emit(state, { type: "skill.capability_denied", step: index + 1, tool: tool.name, skillId: step.skillId });
          throw new PolicyDeniedError(tool.name, "Skill capability is not explicitly allowed by the host");
        }
      }
      // Hash inputs only when an approval decision needs an exact-input binding.
      // Unknown policy implementations retain the conservative hashing behavior.
      const needsDigest = typeof this.policy.requiresApproval === "function"
        ? this.policy.requiresApproval(tool.name) || Boolean(approval)
        : true;
      const digest = needsDigest ? await inputDigest(step.input ?? {}) : undefined;
      let verifiedApproval;
      if (approval) {
        verifiedApproval = await this.verifyApproval(approval, {
          taskId: state.taskId, step: index + 1, toolName: tool.name, inputDigest: digest
        });
      }
      const scopedApproval = verifiedApproval === true ? {
        verified: true, taskId: state.taskId, step: index + 1, toolName: tool.name, inputDigest: digest
      } : undefined;
      const decision = this.policy.evaluate(tool, {
        taskId: state.taskId, step: index + 1, inputDigest: digest, approval: scopedApproval
      });
      this.#emit(state, {
        type: "policy.evaluated", step: index + 1, tool: tool.name,
        inputDigest: digest, decision: decision.decision, reason: decision.reason
      });

      if (decision.decision === "confirm") {
        this.#pending.set(state.taskId, state);
        this.#emit(state, { type: "task.awaiting_approval", step: index + 1, tool: tool.name, inputDigest: digest });
        return {
          status: "awaiting_approval", taskId: state.taskId,
          results: [...state.results], audit: [...state.audit],
          pending: { step: index + 1, tool: tool.name, inputDigest: digest, reason: decision.reason }
        };
      }
      if (decision.decision !== "allow") {
        this.#pending.delete(state.taskId);
        this.#emit(state, { type: "task.denied", step: index + 1, tool: tool.name, reason: decision.reason });
        throw new PolicyDeniedError(tool.name, decision.reason);
      }

      if (step.skillId !== undefined) {
        let executionAllowed = false;
        try {
          executionAllowed = await this.authorizeTool({
            skillId: step.skillId, toolName: tool.name, workerRole: this.workerRole,
            taskId: state.taskId, step: index + 1, phase: "pre-execution"
          }) === true;
        } catch {
          executionAllowed = false;
        }
        if (!executionAllowed) {
          this.#pending.delete(state.taskId);
          this.#emit(state, {
            type: "skill.execution_blocked", step: index + 1,
            tool: tool.name, skillId: step.skillId,
            reason: "Skill was revoked, quarantined, or its security state is unavailable"
          });
          throw new PolicyDeniedError(tool.name, "Skill security state no longer permits execution");
        }
      }

      let executionInvoked = false;
      try {
        // Invoke immediately after the final authorization check. Emit the
        // observer event only after invocation so a synchronous observer
        // cannot revoke the Skill in the gap before the side effect begins.
        if (state.signal?.aborted) throw state.signal.reason ?? new DOMException("Task aborted", "AbortError");
        const pendingExecution = tool.execute(step.input ?? {}, {
          taskId: state.taskId, step: index + 1, signal: state.signal
        });
        executionInvoked = true;
        this.#emit(state, { type: "tool.started", step: index + 1, tool: tool.name });
        const output = await pendingExecution;
        state.results.push({ step: index + 1, tool: tool.name, output });
        this.#emit(state, { type: "tool.completed", step: index + 1, tool: tool.name });
        state.index += 1;
        approval = undefined;
        if (state.signal?.aborted) {
          this.#pending.delete(state.taskId);
          this.#emit(state, { type: "task.cancelled", step: state.index + 1, reason: "Cancellation requested during tool execution" });
          return { status: "cancelled", taskId: state.taskId, results: [...state.results], audit: [...state.audit] };
        } // approvals are single-use and bound to one exact input digest
      } catch (error) {
        this.#pending.delete(state.taskId);
        if (state.signal?.aborted || error?.name === "AbortError") {
          this.#emit(state, { type: "task.cancelled", step: index + 1, tool: tool.name });
          return { status: "cancelled", taskId: state.taskId, results: [...state.results], audit: [...state.audit] };
        }
        if (!executionInvoked) {
          this.#emit(state, { type: "tool.started", step: index + 1, tool: tool.name });
        }
        this.#emit(state, { type: "tool.failed", step: index + 1, tool: tool.name, error: error.message });
        this.#emit(state, { type: "task.failed", step: index + 1 });
        return {
          status: "failed", taskId: state.taskId, results: [...state.results], audit: [...state.audit],
          error: { name: error.name, message: error.message }
        };
      }
    }
    this.#pending.delete(state.taskId);
    this.#emit(state, { type: "task.completed", resultCount: state.results.length });
    return { status: "completed", taskId: state.taskId, results: [...state.results], audit: [...state.audit] };
  }
}
