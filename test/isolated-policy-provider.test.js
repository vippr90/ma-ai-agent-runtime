import test from "node:test";
import assert from "node:assert/strict";
import { IsolatedPolicyProvider } from "../src/isolated-policy-provider.js";

const tool = Object.freeze({
  name: "read_status",
  description: "Read status",
  inputSchema: { type: "object", properties: {} },
  tags: Object.freeze(["read"])
});

test("isolated provider sends versioned metadata-only JSON input", async () => {
  let received;
  const provider = new IsolatedPolicyProvider({
    policyVersion: "bundle-12",
    executor: {
      async evaluate(payload) {
        received = payload;
        return { decision: "allow", reason: "permitted", policyVersion: payload.policyVersion };
      }
    }
  });
  const result = await provider.evaluate(tool, { taskId: "task-1" });
  assert.equal(received.schemaVersion, "ma.policy.input.v1");
  assert.equal(received.tool.name, "read_status");
  assert.equal("execute" in received.tool, false);
  assert.equal(result.decision, "allow");
  assert.equal(result.policyVersion, "bundle-12");
});

test("isolated provider rejects oversized policy input before executor invocation", async () => {
  let invoked = false;
  const provider = new IsolatedPolicyProvider({
    maxInputBytes: 16,
    executor: { evaluate: async () => { invoked = true; return { decision: "allow" }; } }
  });
  await assert.rejects(provider.evaluate(tool, { taskId: "large-input" }), /maxInputBytes/);
  assert.equal(invoked, false);
});

test("isolated provider times out, aborts executor signal, and rejects", async () => {
  let observedSignal;
  const provider = new IsolatedPolicyProvider({
    timeoutMs: 10,
    executor: {
      evaluate(_payload, { signal }) {
        observedSignal = signal;
        return new Promise(() => {});
      }
    }
  });
  await assert.rejects(provider.evaluate(tool, { taskId: "timeout" }), /timed out/);
  assert.equal(observedSignal.aborted, true);
});

test("isolated provider propagates caller cancellation", async () => {
  const parent = new AbortController();
  let observedSignal;
  const provider = new IsolatedPolicyProvider({
    timeoutMs: 1000,
    executor: {
      evaluate(_payload, { signal }) {
        observedSignal = signal;
        return new Promise(() => {});
      }
    }
  });
  const pending = provider.evaluate(tool, { taskId: "cancel", signal: parent.signal });
  await Promise.resolve();
  parent.abort();
  await assert.rejects(pending, /aborted/);
  assert.equal(observedSignal.aborted, true);
});

test("invalid executor decisions are rejected", async () => {
  const provider = new IsolatedPolicyProvider({
    executor: { evaluate: async () => ({ decision: "maybe" }) }
  });
  await assert.rejects(provider.evaluate(tool, { taskId: "invalid" }), /invalid decision/);
});
