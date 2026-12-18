import test from "node:test";
import assert from "node:assert/strict";
import { validateTaskPlan } from "../src/task-orchestrator.js";

test("accepts a bounded sequential plan with earlier dependencies", () => {
  assert.deepEqual(validateTaskPlan([
    { agentId: "agent-a", instruction: "Research the topic" },
    { agentId: "agent-b", instruction: "Analyze findings", dependsOn: [1] },
    { agentId: "agent-c", instruction: "Synthesize", dependsOn: [1, 2] }
  ]), { valid: true });
});

test("rejects missing, empty and oversized plans", () => {
  for (const value of [undefined, [], Array.from({ length: 6 }, (_, i) => ({ agentId: "a", instruction: String(i) }))]) {
    assert.equal(validateTaskPlan(value).valid, false);
  }
});

test("rejects malformed agent assignments and empty instructions", () => {
  assert.equal(validateTaskPlan([{ agentId: "", instruction: "Do work" }]).valid, false);
  assert.equal(validateTaskPlan([{ agentId: "a", instruction: "   " }]).valid, false);
  assert.equal(validateTaskPlan([{ agentId: "a", instruction: "x".repeat(4001) }]).valid, false);
});

test("rejects forward, self, duplicate and non-integer dependencies", () => {
  assert.equal(validateTaskPlan([{ agentId: "a", instruction: "one", dependsOn: [1] }]).valid, false);
  assert.equal(validateTaskPlan([
    { agentId: "a", instruction: "one" },
    { agentId: "b", instruction: "two", dependsOn: [2] }
  ]).valid, false);
  assert.equal(validateTaskPlan([
    { agentId: "a", instruction: "one" },
    { agentId: "b", instruction: "two", dependsOn: [1, 1] }
  ]).valid, false);
  assert.equal(validateTaskPlan([
    { agentId: "a", instruction: "one" },
    { agentId: "b", instruction: "two", dependsOn: ["1"] }
  ]).valid, false);
});
