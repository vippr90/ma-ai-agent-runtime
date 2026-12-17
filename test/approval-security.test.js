import test from "node:test";
import assert from "node:assert/strict";
import { AgentRuntime, ToolRegistry, PolicyEngine } from "../src/index.js";

function fixture(verifyApproval) {
  const calls = [];
  const tools = new ToolRegistry().register({
    name: "publish",
    description: "A side-effecting test tool",
    execute: async (input) => { calls.push(input); return { published: true }; }
  });
  const policy = new PolicyEngine({ mode: "confirm" });
  const runtime = new AgentRuntime({ tools, policy, verifyApproval });
  return { runtime, calls };
}

test("caller-supplied approved=true is not trusted by default", async () => {
  const { runtime, calls } = fixture();
  const first = await runtime.run({ taskId: "task-1", steps: [{ tool: "publish", input: { title: "A" } }] });
  assert.equal(first.status, "awaiting_approval");
  const result = await runtime.resume("task-1", {
    approved: true, taskId: "task-1", toolName: "publish",
    step: 1, inputDigest: first.pending.inputDigest
  });
  assert.equal(result.status, "awaiting_approval");
  assert.equal(calls.length, 0);
});

test("verified approval is scoped to exact task, step, tool and canonical input", async () => {
  let expected;
  const { runtime, calls } = fixture(async (_token, scope) => {
    return JSON.stringify(scope) === JSON.stringify(expected);
  });
  const first = await runtime.run({ taskId: "task-2", steps: [{ tool: "publish", input: { title: "A", count: 1 } }] });
  assert.equal(first.status, "awaiting_approval");
  expected = { taskId: "task-2", step: 1, toolName: "publish", inputDigest: first.pending.inputDigest };
  const result = await runtime.resume("task-2", { opaqueToken: "one-time-token" });
  assert.equal(result.status, "completed");
  assert.deepEqual(calls, [{ title: "A", count: 1 }]);
});

test("a verifier cannot authorize a different input digest", async () => {
  let expected;
  const { runtime, calls } = fixture(async (_token, scope) => {
    return scope.inputDigest === expected;
  });
  const first = await runtime.run({ taskId: "task-3", steps: [{ tool: "publish", input: { title: "original" } }] });
  expected = "0".repeat(64);
  const result = await runtime.resume("task-3", { opaqueToken: "wrong-scope" });
  assert.equal(result.status, "awaiting_approval");
  assert.equal(calls.length, 0);
  assert.notEqual(first.pending.inputDigest, expected);
});

test("canonical input digest is independent of object key order", async () => {
  const { runtime } = fixture();
  const a = await runtime.run({ taskId: "task-4a", steps: [{ tool: "publish", input: { a: 1, b: 2 } }] });
  const b = await runtime.run({ taskId: "task-4b", steps: [{ tool: "publish", input: { b: 2, a: 1 } }] });
  assert.equal(a.pending.inputDigest, b.pending.inputDigest);
});
