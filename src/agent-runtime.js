import { PolicyDeniedError, StepLimitError } from "./errors.js";

const now = () => new Date().toISOString();

export class AgentRuntime {
  constructor({ tools, policy, maxSteps = 8, onEvent = () => {} }) {
    if (!tools || !policy) throw new TypeError("tools and policy are required");
    if (!Number.isInteger(maxSteps) || maxSteps < 1) throw new TypeError("maxSteps must be a positive integer");
    this.tools = tools;
    this.policy = policy;
    this.maxSteps = maxSteps;
    this.onEvent = onEvent;
  }

  async run({ taskId, steps, approval } = {}) {
    if (!taskId || typeof taskId !== "string") throw new TypeError("taskId is required");
    if (!Array.isArray(steps)) throw new TypeError("steps must be an array");
    if (steps.length > this.maxSteps) throw new StepLimitError(this.maxSteps);

    const audit = [];
    const results = [];
    const emit = (event) => {
      const record = Object.freeze({ timestamp: now(), taskId, ...event });
      audit.push(record);
      this.onEvent(record);
    };

    emit({ type: "task.started", stepCount: steps.length });
    for (let index = 0; index < steps.length; index += 1) {
      const step = steps[index];
      const tool = this.tools.get(step.tool);
      const context = { taskId, approval };
      const decision = this.policy.evaluate(tool, context);
      emit({ type: "policy.evaluated", step: index + 1, tool: tool.name, decision: decision.decision, reason: decision.reason });

      if (decision.decision === "confirm") {
        emit({ type: "task.awaiting_approval", step: index + 1, tool: tool.name });
        return { status: "awaiting_approval", taskId, results, audit, pending: { step: index + 1, tool: tool.name, reason: decision.reason } };
      }
      if (decision.decision !== "allow") {
        emit({ type: "task.denied", step: index + 1, tool: tool.name, reason: decision.reason });
        throw new PolicyDeniedError(tool.name, decision.reason);
      }

      emit({ type: "tool.started", step: index + 1, tool: tool.name });
      try {
        const output = await tool.execute(step.input ?? {}, { taskId, step: index + 1 });
        results.push({ step: index + 1, tool: tool.name, output });
        emit({ type: "tool.completed", step: index + 1, tool: tool.name });
      } catch (error) {
        emit({ type: "tool.failed", step: index + 1, tool: tool.name, error: error.message });
        emit({ type: "task.failed", step: index + 1 });
        return { status: "failed", taskId, results, audit, error: { name: error.name, message: error.message } };
      }
    }
    emit({ type: "task.completed", resultCount: results.length });
    return { status: "completed", taskId, results, audit };
  }
}
