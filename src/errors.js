export class MAError extends Error {
  constructor(message, code = "MA_ERROR", details = {}) {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
    this.details = details;
  }
}
export class PolicyDeniedError extends MAError {
  constructor(toolName, reason) {
    super(`Policy denied tool "${toolName}": ${reason}`, "POLICY_DENIED", { toolName, reason });
  }
}
export class ToolNotFoundError extends MAError {
  constructor(name) { super(`Tool not registered: ${name}`, "TOOL_NOT_FOUND", { name }); }
}
export class StepLimitError extends MAError {
  constructor(limit) { super(`Agent exceeded the maximum step count (${limit})`, "STEP_LIMIT", { limit }); }
}

export class ToolInputValidationError extends MAError {
  constructor(toolName, reason) {
    super(`Invalid input for tool "${toolName}": ${reason}`, "TOOL_INPUT_INVALID", { toolName, reason });
  }
}
