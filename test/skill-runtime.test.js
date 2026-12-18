import test from "node:test";
import assert from "node:assert/strict";
import { listSkillsForRole, validateSkillRun } from "../src/skill-runtime.js";

test("skill catalog is filtered by Agent role", () => {
  assert.deepEqual(listSkillsForRole("worker").map(skill => skill.id), ["system.clock-check"]);
  assert.equal(listSkillsForRole("researcher").length, 3);
});

test("memory recall produces a bounded, validated tool plan", () => {
  const result = validateSkillRun("researcher", "memory.recall", { query: " MA Core " });
  assert.equal(result.valid, true);
  assert.equal(result.skill.version, "1.0.0");
  assert.deepEqual(result.plan, [{ tool: "memory.search", input: { query: "MA Core" } }]);
});

test("context snapshot resolves to an ordered two-step plan", () => {
  const result = validateSkillRun("analyst", "context.snapshot", { query: "runtime" });
  assert.equal(result.valid, true);
  assert.deepEqual(result.plan.map(step => step.tool), ["memory.search", "system.time"]);
});

test("worker cannot invoke memory skills and unknown skills fail closed", () => {
  assert.equal(validateSkillRun("worker", "memory.recall", { query: "abc" }).error, "SKILL_FORBIDDEN");
  assert.equal(validateSkillRun("worker", "unknown.skill", {}).error, "SKILL_NOT_FOUND");
});

test("skill inputs reject extra fields, wrong types and oversized values", () => {
  assert.equal(validateSkillRun("researcher", "memory.recall", { query: "abc", url: "https://example.com" }).error, "SKILL_INPUT_INVALID");
  assert.equal(validateSkillRun("researcher", "memory.recall", { query: 9 }).error, "SKILL_INPUT_INVALID");
  assert.equal(validateSkillRun("researcher", "memory.recall", { query: "x".repeat(121) }).error, "SKILL_INPUT_INVALID");
  assert.equal(validateSkillRun("worker", "system.clock-check", { query: "abc" }).error, "SKILL_INPUT_INVALID");
});

test("skill definitions cannot inject arbitrary tools or invalid tool arguments", () => {
  const result = validateSkillRun("researcher", "context.snapshot", { query: "secure" });
  assert.equal(result.plan.every(step => ["memory.search", "system.time"].includes(step.tool)), true);
});
