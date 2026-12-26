import test from "node:test";
import assert from "node:assert/strict";
import { assessTeamNeed } from "../src/team-router.js";

test("routes a short bounded question to a single agent", () => {
  const result = assessTeamNeed("What does D1 mean?");
  assert.equal(result.valid, true);
  assert.equal(result.mode, "single_agent");
});

test("routes a multi-stage engineering objective to the specialist team", () => {
  const result = assessTeamNeed("Research and compare architecture options, implement the migration, debug regressions, run security audit and verify deployment.");
  assert.equal(result.valid, true);
  assert.equal(result.mode, "multi_ai_team");
  assert.ok(result.reasons.includes("engineering"));
  assert.ok(result.reasons.includes("multi_step") || result.reasons.includes("decision"));
});

test("routes high-impact destructive or credential tasks to team review", () => {
  const result = assessTeamNeed("Review production data deletion permissions and credentials, assess security and prepare rollback plan.");
  assert.equal(result.mode, "multi_ai_team");
  assert.ok(result.reasons.includes("risk"));
});

test("rejects empty and oversized objectives", () => {
  assert.equal(assessTeamNeed(" ").error, "TEAM_OBJECTIVE_INVALID");
  assert.equal(assessTeamNeed("x".repeat(5001)).error, "TEAM_OBJECTIVE_INVALID");
});
