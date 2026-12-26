import test from "node:test";
import assert from "node:assert/strict";
import { validateTaskConfig, validateTaskPlan } from "../src/task-orchestrator.js";

test("accepts a bounded sequential plan with earlier dependencies, including a six-step dialogue", () => {
  assert.deepEqual(validateTaskPlan([
    { agentId: "agent-a", instruction: "Research the topic" },
    { agentId: "agent-b", instruction: "Analyze findings", dependsOn: [1] },
    { agentId: "agent-c", instruction: "Synthesize", dependsOn: [1, 2] }
  ]), { valid: true });
});

test("accepts six bounded steps with repeated agent identities for dialogue turns", () => {
  const steps = Array.from({ length: 6 }, (_, index) => ({
    agentId: index % 2 === 0 ? "researcher" : "analyst",
    instruction: "Dialogue step " + (index + 1),
    dependsOn: index === 0 ? [] : Array.from({ length: index }, (_, dependency) => dependency + 1)
  }));
  assert.deepEqual(validateTaskPlan(steps), { valid: true });
});

test("rejects missing, empty and plans above six steps", () => {
  for (const value of [undefined, [], Array.from({ length: 7 }, (_, i) => ({ agentId: "a", instruction: String(i) }))]) {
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

test("task provider config defaults to available providers with a quorum of one", () => {
  assert.deepEqual(validateTaskConfig({}, ["cloudflare-ai", "cloudflare-ai-gemma"]), {
    valid: true, config: { providers: ["cloudflare-ai", "cloudflare-ai-gemma"], minResponses: 1 }
  });
});

test("task provider config rejects unknown, duplicate and empty provider selections", () => {
  for (const providers of [[], ["missing"], ["cloudflare-ai", "cloudflare-ai"]]) {
    assert.equal(validateTaskConfig({ providers }, ["cloudflare-ai"]).valid, false);
  }
  assert.equal(validateTaskConfig({ providers: ["cloudflare-ai"], endpoint: "https://evil" }, ["cloudflare-ai"]).error, "TASK_CONFIG_INVALID");
});

test("task quorum must be an integer within the selected provider count", () => {
  for (const minResponses of [0, -1, 1.5, 2, 8, "1"]) {
    assert.equal(validateTaskConfig({ providers: ["cloudflare-ai"], minResponses }, ["cloudflare-ai"]).valid, false);
  }
  assert.equal(validateTaskConfig({ providers: ["cloudflare-ai", "cloudflare-ai-gemma"], minResponses: 2 }, ["cloudflare-ai", "cloudflare-ai-gemma"]).valid, true);
});
