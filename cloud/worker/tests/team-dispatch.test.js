import test from "node:test";
import assert from "node:assert/strict";
import { buildTeamDispatch, verifyTeamDispatch, shouldContinueDebate } from "../src/team-dispatch.js";

const agents = [
  { id: "r1", role: "researcher", status: "active" },
  { id: "a1", role: "analyst", status: "active" },
  { id: "w1", role: "worker", status: "active" },
  { id: "s1", role: "supervisor", status: "active" }
];

test("team dispatch creates two bounded challenge rounds using the same four specialists", () => {
  const plan = buildTeamDispatch(agents, "Improve MA Core");
  assert.equal(plan.valid, true);
  assert.deepEqual(plan.steps.map(step => step.role), ["researcher", "analyst", "researcher", "analyst", "worker", "supervisor"]);
  assert.deepEqual(plan.steps.map(step => step.dependsOn), [[], [1], [1, 2], [1, 2, 3], [1, 2, 3, 4], [1, 2, 3, 4, 5]]);
  assert.deepEqual(plan.steps.map(step => step.agentId), ["r1", "a1", "r1", "a1", "w1", "s1"]);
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

test("independent verifier rejects role substitution and broken dependencies", () => {
  const plan = buildTeamDispatch(agents, "Improve MA Core");
  const unsafe = { ...plan, steps: plan.steps.map((step, index) => ({
    ...step,
    role: index === 2 ? "analyst" : step.role,
    dependsOn: index === 1 ? [6] : step.dependsOn
  })) };
  const result = verifyTeamDispatch(unsafe);
  assert.equal(result.status, "rejected");
  assert.ok(result.failures.includes("TEAM_ROLE_ORDER_INVALID"));
  assert.ok(result.failures.includes("TEAM_DEPENDENCY_INVALID"));
});

test("verifier requires one distinct active identity per specialist role", () => {
  const plan = buildTeamDispatch(agents, "Improve MA Core");
  const unsafe = { ...plan, steps: plan.steps.map(step => step.role === "supervisor" ? { ...step, agentId: "r1" } : step) };
  assert.ok(verifyTeamDispatch(unsafe).failures.includes("TEAM_SPECIALISTS_NOT_DISTINCT"));
});


test("adaptive debate opens the optional exchange only on an explicit CONTINUE decision", () => {
  assert.equal(shouldContinueDebate("Findings\\nMA_DEBATE_DECISION: CONTINUE"), true);
  assert.equal(shouldContinueDebate("MA_DEBATE_DECISION: PROCEED"), false);
  assert.equal(shouldContinueDebate("The analyst forgot to decide."), false);
  assert.equal(shouldContinueDebate("MA_DEBATE_DECISION: CONTINUE" + "x".repeat(12001)), false);
  assert.equal(shouldContinueDebate(null), false);
});
