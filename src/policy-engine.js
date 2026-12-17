import { PolicyDeniedError } from "./errors.js";

export class PolicyEngine {
  constructor({ mode = "confirm", allow = [], deny = [], requireApprovalFor = [] } = {}) {
    if (!["open", "confirm", "restricted"].includes(mode)) throw new TypeError("Invalid policy mode");
    this.mode = mode;
    this.allow = new Set(allow);
    this.deny = new Set(deny);
    this.requireApprovalFor = new Set(requireApprovalFor);
  }

  requiresApproval(toolName) {
    if (this.deny.has(toolName)) return false;
    if (this.mode === "restricted" && !this.allow.has(toolName)) return false;
    return this.mode === "confirm" || this.requireApprovalFor.has(toolName);
  }

  evaluate(tool, context = {}) {
    if (this.deny.has(tool.name)) return { decision: "deny", reason: "Tool is explicitly denied" };
    if (this.mode === "restricted" && !this.allow.has(tool.name)) {
      return { decision: "deny", reason: "Tool is not on the restricted-mode allowlist" };
    }
    const needsApproval = this.mode === "confirm" || this.requireApprovalFor.has(tool.name);
    const approval = context.approval;
    const approved = approval?.verified === true &&
      approval?.toolName === tool.name &&
      approval?.taskId === context.taskId &&
      approval?.step === context.step &&
      approval?.inputDigest === context.inputDigest &&
      typeof context.inputDigest === "string" && /^[a-f0-9]{64}$/.test(context.inputDigest);
    if (needsApproval && !approved) return { decision: "confirm", reason: "A verified, unexpired approval for this exact task, step, tool and input is required" };
    return { decision: "allow", reason: "Policy permits execution" };
  }

  assertAllowed(tool, context) {
    const result = this.evaluate(tool, context);
    if (result.decision !== "allow") throw new PolicyDeniedError(tool.name, result.reason);
    return result;
  }
}
