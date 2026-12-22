import test from "node:test";
import assert from "node:assert/strict";
import { AgentRuntime, ToolRegistry, PolicyEngine, PolicyDeniedError, StepLimitError } from "../src/index.js";

function makeTools(counter = { value: 0 }) {
  const tools = new ToolRegistry();
  tools.register({ name: "add", description: "Add two numbers", execute: ({ a, b }) => { counter.value++; return a + b; } });
  tools.register({ name: "danger", execute: () => "should not run" });
  return tools;
}

test("open policy executes a registered tool and records an audit trail", async () => {
  const runtime = new AgentRuntime({ tools: makeTools(), policy: new PolicyEngine({ mode: "open" }) });
  const result = await runtime.run({ taskId: "t-1", steps: [{ tool: "add", input: { a: 2, b: 3 } }] });
  assert.equal(result.status, "completed");
  assert.equal(result.results[0].output, 5);
  assert.ok(result.audit.some(e => e.type === "tool.completed"));
});

test("confirm policy pauses and resumes with matching approval", async () => {
  const counter = { value: 0 };
  const runtime = new AgentRuntime({ tools: makeTools(counter), policy: new PolicyEngine({ mode: "confirm" }) });
  const pending = await runtime.run({ taskId: "t-2", steps: [{ tool: "add", input: { a: 1, b: 1 } }] });
  assert.equal(pending.status, "awaiting_approval");
  assert.equal(counter.value, 0);
  const approved = await runtime.resume("t-2", { taskId: "t-2", toolName: "add", approved: true });
  assert.equal(approved.status, "completed");
  assert.equal(counter.value, 1);
});

test("resume never replays completed earlier steps after a later approval gate", async () => {
  const counter = { value: 0 };
  const runtime = new AgentRuntime({ tools: makeTools(counter), policy: new PolicyEngine({ mode: "confirm" }) });
  const steps = [
    { tool: "add", input: { a: 1, b: 2 } },
    { tool: "add", input: { a: 3, b: 4 } }
  ];
  const firstPause = await runtime.run({ taskId: "t-resume", steps });
  assert.equal(firstPause.status, "awaiting_approval");
  const afterFirstApproval = await runtime.resume("t-resume", { taskId: "t-resume", toolName: "add", approved: true });
  assert.equal(afterFirstApproval.status, "awaiting_approval");
  assert.equal(counter.value, 1);
  const completed = await runtime.resume("t-resume", { taskId: "t-resume", toolName: "add", approved: true });
  assert.equal(completed.status, "completed");
  assert.equal(counter.value, 2);
  assert.deepEqual(completed.results.map(item => item.output), [3, 7]);
});

test("restricted policy denies tools outside the allowlist", async () => {
  const runtime = new AgentRuntime({ tools: makeTools(), policy: new PolicyEngine({ mode: "restricted", allow: ["add"] }) });
  await assert.rejects(() => runtime.run({ taskId: "t-3", steps: [{ tool: "danger" }] }), PolicyDeniedError);
});

test("step limit is enforced before execution", async () => {
  const runtime = new AgentRuntime({ tools: makeTools(), policy: new PolicyEngine({ mode: "open" }), maxSteps: 1 });
  await assert.rejects(() => runtime.run({ taskId: "t-4", steps: [{ tool: "add" }, { tool: "add" }] }), StepLimitError);
});

test("tool execution errors are treated as uncertain side effects", async () => {
  const tools = new ToolRegistry();
  tools.register({ name: "explode", execute: () => { throw new Error("boom"); } });
  const runtime = new AgentRuntime({ tools, policy: new PolicyEngine({ mode: "open" }) });
  const result = await runtime.run({ taskId: "t-5", steps: [{ tool: "explode" }] });
  assert.equal(result.status, "interrupted");
  assert.equal(result.recovery, "manual_reconciliation_required");
  assert.equal(result.error.message, "boom");
  assert.ok(result.audit.some(event => event.type === "task.interrupted"));
});

test("duplicate tool names are rejected", () => {
  const tools = makeTools();
  assert.throws(() => tools.register({ name: "add", execute: () => 0 }), /already registered/);
});

test("pending task can be cancelled and cannot later be resumed", async () => {
  const runtime = new AgentRuntime({ tools: makeTools(), policy: new PolicyEngine({ mode: "confirm" }) });
  await runtime.run({ taskId: "t-cancel", steps: [{ tool: "add" }] });
  assert.equal(await runtime.cancel("t-cancel"), true);
  assert.equal(await runtime.cancel("t-cancel"), false);
  await assert.rejects(() => runtime.resume("t-cancel", { taskId: "t-cancel", toolName: "add", approved: true }), /No task is awaiting approval/);
});
