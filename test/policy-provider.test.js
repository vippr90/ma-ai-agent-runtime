import test from "node:test";
import assert from "node:assert/strict";
import {
  AgentRuntime,
  ToolRegistry,
  PolicyEngine,
  PolicyProvider,
  LocalPolicyProvider,
  PolicyDeniedError
} from "../src/index.js";

function tools(counter) {
  const registry = new ToolRegistry();
  registry.register({
    name: "write",
    execute: () => { counter.value += 1; return "written"; }
  });
  return registry;
}

test("async policy provider can allow a tool and preserve policy metadata", async () => {
  const counter = { value: 0 };
  const provider = new class extends PolicyProvider {
    async evaluate(tool) {
      assert.equal(tool.name, "write");
      return { decision: "allow", reason: "approved by test policy", policyVersion: "v7" };
    }
  }();
  const runtime = new AgentRuntime({ tools: tools(counter), policyProvider: provider });
  const result = await runtime.run({ taskId: "provider-async-allow", steps: [{ tool: "write" }] });
  assert.equal(result.status, "completed");
  assert.equal(counter.value, 1);
  const evaluated = result.audit.find(event => event.type === "policy.evaluated");
  assert.equal(evaluated.policyVersion, "v7");
});

test("legacy synchronous PolicyEngine remains supported directly", async () => {
  const counter = { value: 0 };
  const runtime = new AgentRuntime({
    tools: tools(counter),
    policy: new PolicyEngine({ mode: "open" })
  });
  const result = await runtime.run({ taskId: "provider-legacy", steps: [{ tool: "write" }] });
  assert.equal(result.status, "completed");
  assert.equal(counter.value, 1);
});

test("LocalPolicyProvider adapts the built-in policy engine", async () => {
  const counter = { value: 0 };
  const provider = new LocalPolicyProvider({ engine: new PolicyEngine({ mode: "open" }) });
  const runtime = new AgentRuntime({ tools: tools(counter), policyProvider: provider });
  const result = await runtime.run({ taskId: "provider-local", steps: [{ tool: "write" }] });
  assert.equal(result.status, "completed");
  assert.equal(counter.value, 1);
});

test("provider errors fail closed and never execute the tool", async () => {
  const counter = { value: 0 };
  const provider = { evaluate: async () => { throw new Error("policy service unavailable"); } };
  const runtime = new AgentRuntime({ tools: tools(counter), policyProvider: provider });
  await assert.rejects(
    runtime.run({ taskId: "provider-error", steps: [{ tool: "write" }] }),
    error => error instanceof PolicyDeniedError && /failed closed/.test(error.message)
  );
  assert.equal(counter.value, 0);
});

test("malformed provider decisions fail closed", async () => {
  const counter = { value: 0 };
  const provider = { evaluate: () => ({ decision: "maybe", reason: "unknown" }) };
  const runtime = new AgentRuntime({ tools: tools(counter), policyProvider: provider });
  await assert.rejects(
    runtime.run({ taskId: "provider-invalid", steps: [{ tool: "write" }] }),
    PolicyDeniedError
  );
  assert.equal(counter.value, 0);
});

test("provider must implement evaluate", () => {
  assert.throws(() => new AgentRuntime({
    tools: tools({ value: 0 }),
    policyProvider: {}
  }), /policyProvider.evaluate/);
});

test("provider timeout aborts evaluation and fails closed", async () => {
  const counter = { value: 0 };
  let observedSignal;
  const provider = {
    evaluate: (_tool, context) => {
      observedSignal = context.signal;
      return new Promise(() => {});
    }
  };
  const runtime = new AgentRuntime({
    tools: tools(counter),
    policyProvider: provider,
    policyTimeoutMs: 10
  });
  await assert.rejects(
    runtime.run({ taskId: "provider-timeout", steps: [{ tool: "write" }] }),
    error => error instanceof PolicyDeniedError && /failed closed/.test(error.message)
  );
  assert.equal(counter.value, 0);
  assert.equal(observedSignal.aborted, true);
});

test("async provider confirmation still requires matching approval", async () => {
  const counter = { value: 0 };
  const provider = {
    async evaluate(_tool, context) {
      return context.approval?.taskId === context.taskId &&
        context.approval?.toolName === "write" &&
        context.approval?.approved === true
        ? { decision: "allow", reason: "approved" }
        : { decision: "confirm", reason: "human approval required" };
    }
  };
  const runtime = new AgentRuntime({ tools: tools(counter), policyProvider: provider });
  const pending = await runtime.run({ taskId: "provider-confirm", steps: [{ tool: "write" }] });
  assert.equal(pending.status, "awaiting_approval");
  assert.equal(counter.value, 0);
  const completed = await runtime.resume("provider-confirm", {
    taskId: "provider-confirm",
    toolName: "write",
    approved: true
  });
  assert.equal(completed.status, "completed");
  assert.equal(counter.value, 1);
});

test("policy provider receives metadata but never the executable tool handle", async () => {
  const counter = { value: 0 };
  const provider = {
    evaluate: async (tool) => {
      assert.equal(tool.name, "write");
      assert.equal("execute" in tool, false);
      return { decision: "allow", reason: "metadata-only evaluation" };
    }
  };
  const runtime = new AgentRuntime({ tools: tools(counter), policyProvider: provider });
  const result = await runtime.run({ taskId: "provider-no-capability-leak", steps: [{ tool: "write" }] });
  assert.equal(result.status, "completed");
  assert.equal(counter.value, 1);
});
