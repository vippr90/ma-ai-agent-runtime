import { PolicyDeniedError, StepLimitError } from "./errors.js";

const now = () => new Date().toISOString();

export class AgentRuntime {
  #pending = new Map();

  constructor({ tools, policy, maxSteps = 8, onEvent = () => {}, store = null }) {
    if (!tools || !policy) throw new TypeError("tools and policy are required");
    if (!Number.isInteger(maxSteps) || maxSteps < 1) throw new TypeError("maxSteps must be a positive integer");
    if (store && (typeof store.load !== "function" || typeof store.save !== "function" || typeof store.remove !== "function")) {
      throw new TypeError("store must implement load(taskId), save(state), and remove(taskId)");
    }
    this.tools = tools;
    this.policy = policy;
    this.maxSteps = maxSteps;
    this.onEvent = onEvent;
    this.store = store;
  }

  async #persist(state) {
    if (this.store) await this.store.save(state);
  }

  async run({ taskId, steps } = {}) {
    if (!taskId || typeof taskId !== "string") throw new TypeError("taskId is required");
    if (!Array.isArray(steps)) throw new TypeError("steps must be an array");
    if (steps.length > this.maxSteps) throw new StepLimitError(this.maxSteps);
    if (this.#pending.has(taskId)) throw new TypeError(`Task already awaits approval: ${taskId}`);
    if (this.store && await this.store.load(taskId)) throw new TypeError(`Task ID already exists in persistent storage: ${taskId}`);

    const state = { taskId, steps, index: 0, results: [], audit: [], status: "running", executionState: "idle", currentStep: null };
    this.#emit(state, { type: "task.started", stepCount: steps.length });
    await this.#persist(state);
    return this.#continue(state);
  }

  async resume(taskId, approval) {
    let state = this.#pending.get(taskId);
    if (!state && this.store) {
      state = await this.store.load(taskId);
      if (state?.executionState === "executing") {
        state.status = "interrupted";
        state.executionState = "uncertain";
        this.#emit(state, {
          type: "task.interrupted",
          step: Number.isInteger(state.currentStep) ? state.currentStep + 1 : state.index + 1,
          reason: "Execution outcome is uncertain; automatic replay is disabled."
        });
        await this.#persist(state);
        return this.#result(state, "interrupted", {
          recovery: "manual_reconciliation_required",
          message: "The process stopped during a tool call. Check the external side effect before deciding whether to continue."
        });
      }
      if (state && ["completed", "failed", "cancelled", "denied", "interrupted"].includes(state.status)) {
        return this.#result(state, state.status);
      }
    }
    if (!state) throw new TypeError(`No task is awaiting approval: ${taskId}`);
    if (state.executionState === "executing") return this.#result(state, "interrupted", { recovery: "manual_reconciliation_required" });
    return this.#continue(state, approval);
  }

  async cancel(taskId) {
    let state = this.#pending.get(taskId);
    if (!state && this.store) state = await this.store.load(taskId);
    if (!state || state.status !== "awaiting_approval") return false;
    this.#pending.delete(taskId);
    state.status = "cancelled";
    this.#emit(state, { type: "task.cancelled", step: state.index + 1 });
    await this.#persist(state);
    return true;
  }

  /**
   * Resolve an interrupted side effect only after an operator has checked the
   * external system. This is an explicit assertion, not cryptographic proof.
   * outcome="applied" records the supplied result and advances; "not_applied"
   * authorizes a retry of the uncertain step after recording the evidence.
   */
  async reconcile(taskId, { outcome, evidence, output } = {}) {
    if (typeof taskId !== "string" || !taskId.trim()) throw new TypeError("taskId is required");
    if (!this.store) throw new TypeError("reconciliation requires a durable task store");
    if (!(["applied", "not_applied"].includes(outcome))) throw new TypeError("outcome must be applied or not_applied");
    if (typeof evidence !== "string" || evidence.trim().length < 10) {
      throw new TypeError("evidence must describe the external-state check (at least 10 characters)");
    }
    const state = await this.store.load(taskId);
    if (!state || state.status !== "interrupted" || state.executionState !== "uncertain") {
      throw new TypeError("Task is not awaiting interrupted-execution reconciliation");
    }
    const index = state.currentStep;
    if (!Number.isInteger(index) || index < 0 || index >= state.steps.length) {
      throw new Error("Interrupted task has no valid current step");
    }
    const step = state.steps[index];
    const tool = this.tools.get(step.tool);
    this.#emit(state, { type: "task.reconciled", step: index + 1, tool: tool.name, outcome, evidence: evidence.trim() });
    if (outcome === "applied") {
      state.results.push({ step: index + 1, tool: tool.name, output });
      state.index = index + 1;
    } else {
      state.index = index;
    }
    state.status = "running";
    state.executionState = "idle";
    state.currentStep = null;
    await this.#persist(state);
    return this.#continue(state);
  }

  #emit(state, event) {
    const record = Object.freeze({ timestamp: now(), taskId: state.taskId, ...event });
    state.audit.push(record);
    this.onEvent(record);
  }

  #result(state, status, extra = {}) {
    return { status, taskId: state.taskId, results: [...state.results], audit: [...state.audit], ...extra };
  }

  async #continue(state, approval) {
    state.status = "running";
    while (state.index < state.steps.length) {
      const index = state.index;
      const step = state.steps[index];
      const tool = this.tools.get(step.tool);
      const decision = this.policy.evaluate(tool, { taskId: state.taskId, approval });
      this.#emit(state, { type: "policy.evaluated", step: index + 1, tool: tool.name, decision: decision.decision, reason: decision.reason });

      if (decision.decision === "confirm") {
        state.status = "awaiting_approval";
        this.#pending.set(state.taskId, state);
        this.#emit(state, { type: "task.awaiting_approval", step: index + 1, tool: tool.name });
        await this.#persist(state);
        return this.#result(state, "awaiting_approval", {
          pending: { step: index + 1, tool: tool.name, reason: decision.reason }
        });
      }
      if (decision.decision !== "allow") {
        this.#pending.delete(state.taskId);
        state.status = "denied";
        this.#emit(state, { type: "task.denied", step: index + 1, tool: tool.name, reason: decision.reason });
        await this.#persist(state);
        throw new PolicyDeniedError(tool.name, decision.reason);
      }

      // Mark the side-effect boundary before invoking the tool. Recovery never
      // replays a step whose outcome may be uncertain after a process crash.
      state.executionState = "executing";
      state.currentStep = index;
      this.#emit(state, { type: "tool.started", step: index + 1, tool: tool.name });
      await this.#persist(state);
      let output;
      try {
        output = await tool.execute(step.input ?? {}, { taskId: state.taskId, step: index + 1 });
      } catch (error) {
        // A rejected tool promise does not prove that no external side effect
        // occurred. Treat the outcome as uncertain and require reconciliation.
        this.#pending.delete(state.taskId);
        state.status = "interrupted";
        state.executionState = "uncertain";
        state.currentStep = index;
        this.#emit(state, {
          type: "task.interrupted",
          step: index + 1,
          tool: tool.name,
          reason: "Tool execution rejected; external side effects may have occurred.",
          error: { name: error?.name ?? "Error", message: error?.message ?? String(error) }
        });
        await this.#persist(state);
        return this.#result(state, "interrupted", {
          recovery: "manual_reconciliation_required",
          error: { name: error?.name ?? "Error", message: error?.message ?? String(error) }
        });
      }
      // Keep persistence outside the tool-error handler: a storage failure after
      // a successful side effect must remain an uncertain in-flight state.
      state.results.push({ step: index + 1, tool: tool.name, output });
      state.index += 1;
      state.executionState = "idle";
      state.currentStep = null;
      this.#emit(state, { type: "tool.completed", step: index + 1, tool: tool.name });
      await this.#persist(state);
      approval = undefined;
    }

    this.#pending.delete(state.taskId);
    state.status = "completed";
    state.executionState = "idle";
    this.#emit(state, { type: "task.completed", resultCount: state.results.length });
    await this.#persist(state);
    return this.#result(state, "completed");
  }
}
