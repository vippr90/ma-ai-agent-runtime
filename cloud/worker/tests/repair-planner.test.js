import test from "node:test";
import assert from "node:assert/strict";
import { buildRepairPlan, verifyRepairPlan } from "../src/repair-planner.js";

test("known provider incident produces evidence-led root cause hypotheses", () => {
  const plan = buildRepairPlan({ id: "incident-1", source: "task.step", error_code: "PROVIDER_FAILURE", occurrences: 4,
    context_json: JSON.stringify({ component: "worker", route: "/api/tasks/123456", method: "POST", secret: "never expose" }) });
  assert.equal(plan.classification.code, "PROVIDER_FAILURE");
  assert.equal(plan.diagnosis.confidence, "low");
  assert.ok(plan.diagnosis.alternativeHypotheses.length >= 2);
  assert.ok(plan.diagnosis.evidenceRequired.length >= 2);
  assert.deepEqual(plan.context, { component: "worker", route: "/api/tasks/:id", method: "POST" });
  assert.doesNotMatch(JSON.stringify(plan), /never expose/);
  assert.equal(verifyRepairPlan(plan).status, "passed");
});

test("critical configuration incident forbids automatic database mutation", () => {
  const plan = buildRepairPlan({ id: "critical-1", source: "worker.fetch", error_code: "D1_BINDING_MISSING" });
  assert.equal(plan.classification.severity, "critical");
  assert.equal(plan.execution.productionMutation, false);
  assert.equal(plan.execution.deploymentAllowed, false);
  assert.match(plan.remediation.rollback, /do not mutate/i);
});

test("unknown incident remains an explicit hypothesis rather than a claimed root cause", () => {
  const plan = buildRepairPlan({ id: "unknown-1", source: "unknown", error_code: "NEW_UNMAPPED_CODE" });
  assert.equal(plan.classification.code, "UNKNOWN_ERROR");
  assert.equal(plan.diagnosis.confidence, "low");
  assert.match(plan.diagnosis.primaryHypothesis, /metadata is insufficient/i);
  assert.equal(verifyRepairPlan(plan).status, "passed");
});

test("independent plan gate rejects missing evidence, rollback and unsafe execution", () => {
  const plan = buildRepairPlan({ id: "incident-2", source: "worker", error_code: "INTERNAL_ERROR" });
  const unsafe = { ...plan, diagnosis: { ...plan.diagnosis, evidenceRequired: [] },
    remediation: { ...plan.remediation, rollback: "" }, execution: { ...plan.execution, productionMutation: true } };
  const result = verifyRepairPlan(unsafe);
  assert.equal(result.status, "rejected");
  assert.ok(result.failures.includes("DIAGNOSIS_EVIDENCE_MISSING"));
  assert.ok(result.failures.includes("ROLLBACK_PLAN_MISSING"));
  assert.ok(result.failures.includes("EXECUTION_POLICY_VIOLATION"));
});

test("incident occurrence count is bounded and malformed context is ignored", () => {
  const plan = buildRepairPlan({ id: "incident-3", error_code: "TASK_STEP_FAILURE", occurrences: 9e9, context_json: "not-json" });
  assert.equal(plan.occurrenceCount, 1_000_000);
  assert.deepEqual(plan.context, {});
});
