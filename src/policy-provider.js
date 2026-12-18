/**
 * Provider-neutral authorization contract.
 *
 * Implementations may return a decision synchronously or asynchronously.
 * They must not execute tools; they only decide whether a tool may proceed.
 */
export class PolicyProvider {
  async evaluate(_tool, _context = {}) {
    throw new Error("PolicyProvider.evaluate(tool, context) must be implemented");
  }
}

/** Adapts MA's built-in PolicyEngine to the provider contract. */
export class LocalPolicyProvider extends PolicyProvider {
  constructor({ engine } = {}) {
    super();
    if (!engine || typeof engine.evaluate !== "function") {
      throw new TypeError("engine.evaluate(tool, context) is required");
    }
    this.engine = engine;
  }

  evaluate(tool, context = {}) {
    return this.engine.evaluate(tool, context);
  }
}

/**
 * Validate and copy a provider decision. Unknown, missing, or malformed
 * decisions are errors so the runtime can fail closed before tool execution.
 */
export function normalizePolicyDecision(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("Policy provider must return a decision object");
  }
  if (!["allow", "deny", "confirm"].includes(value.decision)) {
    throw new TypeError("Policy provider returned an invalid decision");
  }
  if (value.reason !== undefined && typeof value.reason !== "string") {
    throw new TypeError("Policy decision reason must be a string");
  }
  if (value.policyVersion !== undefined && typeof value.policyVersion !== "string") {
    throw new TypeError("Policy decision policyVersion must be a string");
  }

  return Object.freeze({
    decision: value.decision,
    reason: value.reason ?? "No reason supplied",
    ...(value.policyVersion === undefined ? {} : { policyVersion: value.policyVersion })
  });
}
