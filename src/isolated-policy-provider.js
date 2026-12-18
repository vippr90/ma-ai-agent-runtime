import { PolicyProvider, normalizePolicyDecision } from "./policy-provider.js";

/**
 * Runs authorization evaluation through an injected isolation executor.
 * The executor must provide genuine isolation and terminate work on abort.
 * This adapter bounds input and wait time; it is not itself a sandbox.
 */
export class IsolatedPolicyProvider extends PolicyProvider {
  constructor({ executor, policyVersion, timeoutMs = 1000, maxInputBytes = 64 * 1024 } = {}) {
    super();
    if (!executor || typeof executor.evaluate !== "function") {
      throw new TypeError("executor.evaluate(payload, { signal }) is required");
    }
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1) throw new TypeError("timeoutMs must be a positive integer");
    if (!Number.isInteger(maxInputBytes) || maxInputBytes < 1) throw new TypeError("maxInputBytes must be a positive integer");
    if (policyVersion !== undefined && typeof policyVersion !== "string") throw new TypeError("policyVersion must be a string");
    this.executor = executor;
    this.policyVersion = policyVersion;
    this.timeoutMs = timeoutMs;
    this.maxInputBytes = maxInputBytes;
  }

  async evaluate(tool, context = {}) {
    const payload = {
      schemaVersion: "ma.policy.input.v1",
      tool: { name: tool.name, description: tool.description, inputSchema: tool.inputSchema, tags: tool.tags },
      task: { taskId: context.taskId, approval: context.approval },
      ...(this.policyVersion === undefined ? {} : { policyVersion: this.policyVersion })
    };
    let serialized;
    try { serialized = JSON.stringify(payload); }
    catch { throw new TypeError("Policy input must be JSON-serializable"); }
    if (serialized === undefined) throw new TypeError("Policy input must be JSON-serializable");
    if (new TextEncoder().encode(serialized).byteLength > this.maxInputBytes) {
      throw new RangeError("Policy input exceeds maxInputBytes");
    }

    const controller = new AbortController();
    const parentSignal = context.signal;
    let rejectAbort;
    const aborted = new Promise((_, reject) => { rejectAbort = reject; });
    const abortFromParent = () => {
      controller.abort(parentSignal?.reason);
      rejectAbort(new Error("Policy evaluation aborted"));
    };
    if (parentSignal?.aborted) abortFromParent();
    else parentSignal?.addEventListener("abort", abortFromParent, { once: true });

    let timeoutId;
    try {
      if (controller.signal.aborted) throw new Error("Policy evaluation aborted");
      const timeout = new Promise((_, reject) => {
        timeoutId = setTimeout(() => {
          reject(new Error("Isolated policy evaluation timed out"));
          controller.abort(new Error("Isolated policy evaluation timed out"));
        }, this.timeoutMs);
      });
      const evaluation = Promise.resolve().then(() =>
        this.executor.evaluate(payload, { signal: controller.signal })
      );
      return normalizePolicyDecision(await Promise.race([evaluation, timeout, aborted]));
    } finally {
      clearTimeout(timeoutId);
      parentSignal?.removeEventListener("abort", abortFromParent);
    }
  }
}
