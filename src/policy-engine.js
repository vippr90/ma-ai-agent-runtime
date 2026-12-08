import { PolicyDeniedError } from "./errors.js";

export class PolicyEngine {
  constructor({ mode = "confirm", allow = [], deny = [], requireApprovalFor = [] } = {}) {
    if (!["open", "confirm", "restricted"].includes(mode)) throw new TypeError("Invalid policy mode");
    this.mode = mode;
    this.allow = new Set(allow);
    this.deny = new Set(deny);
    this.requireApprovalFor = new Set(requireApprovalFor);
  }

  evaluate(tool, context = {}) {
    if (this.deny.has(tool.name)) return { decision: "deny", reason: "Tool is explicitly denied" };
    if (this.mode === "restricted" && !this.allow.has(tool.name)) {
      return { decision: "deny", reason: "Tool is not on the restricted-mode allowlist" };
    }
    const needsApproval = this.mode === "confirm" || this.requireApprovalFor.has(tool.name);
    const approved = context.approval?.toolName === tool.name &&
      context.approval?.approved === true &&
      context.approval?.taskId === context.taskId;
    if (needsApproval && !approved) return { decision: "confirm", reason: "Explicit approval is required" };
    return { decision: "allow", reason: "Policy permits execution" };
  }

  assertAllowed(tool, context) {
    const result = this.evaluate(tool, context);
    if (result.decision !== "allow") throw new PolicyDeniedError(tool.name, result.reason);
    return result;
  }
}
