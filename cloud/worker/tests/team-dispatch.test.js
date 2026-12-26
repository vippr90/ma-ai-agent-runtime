import test from "node:test";
import assert from "node:assert/strict";
import { buildTeamDispatch, verifyTeamDispatch } from "../src/team-dispatch.js";

const agents = [
  { id: "r1", role: "researcher", status: "active" },
  { id: "a1", role: "analyst", status: "active" },
  { id: "w1", role: "worker", status: "active" },
  { id: "s1", role: "supervisor", status: "active" }
];

test("team dispatch assigns four distinct active specialist agents in dependency order", () => {
  const plan = buildTeamDispatch(agents, "Improve MA Core");
  assert.equal(plan.valid, true);
  assert.deepEqual(plan.steps.map(step => step.role), ["researcher", "analyst", "worker", "supervisor"]);
  assert.deepEqual(plan.steps.map(step => step.dependsOn), [[], [1], [1, 2], [1, 2, 3]]);
  assert.equal(new Set(plan.steps.map(step => step.agentId)).size, 4);
  assert.equal(verifyTeamDispatch(plan).status, "passed");
});

test("team dispatch refuses to silently replace a missing specialist", () => {
  const plan = buildTeamDispatch(agents.filter(agent => agent.role !== "worker"), "Improve MA Core");
  assert.equal(plan.valid, false);
  assert.equal(plan.error, "TEAM_ROLE_UNAVAILABLE");
  assert.equal(plan.missingRole, "worker");
});

test("team dispatch rejects blank or oversized objectives", () => {
  assert.equal(buildTeamDispatch(agents, " ").error, "TEAM_OBJECTIVE_INVALID");
  assert.equal(buildTeamDispatch(agents, "x".repeat(5001)).error, "TEAM_OBJECTIVE_INVALID");
});

test("independent team verifier rejects reused agents and broken dependencies", () => {
  const plan = buildTeamDispatch(agents, "Improve MA Core");
  const unsafe = { ...plan, steps: plan.steps.map((step, index) => ({
    ...step, agentId: index ? "r1" : step.agentId, dependsOn: index === 1 ? [4] : step.dependsOn
  })) };
  const result = verifyTeamDispatch(unsafe);
  assert.equal(result.status, "rejected");
  assert.ok(result.failures.includes("TEAM_AGENT_REUSED"));
  assert.ok(result.failures.includes("TEAM_DEPENDENCY_INVALID"));
});
