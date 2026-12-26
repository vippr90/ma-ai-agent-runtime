import test from "node:test";
import assert from "node:assert/strict";
import { evaluateTeamIntelligence } from "../src/team-intelligence.js";

const task = { id: "task-1", status: "completed" };
const messages = [
  { sequence_no: 1, role: "researcher", content: "Evidence from source documentation; verified facts and assumptions; unknown items." },
  { sequence_no: 2, role: "analyst", content: "Critical challenge: identify a gap, contradiction, risk and question. MA_DEBATE_DECISION: PROCEED" },
  { sequence_no: 5, role: "worker", content: "Deliverable completed; implementation tested and rollback documented." },
  { sequence_no: 6, role: "supervisor", content: "Final recommendation; unresolved limitations, risk and verification status." }
];
const steps = [1,2,3,4,5,6].map(sequence_no => ({
  sequence_no, status: "completed",
  error_code: sequence_no === 3 || sequence_no === 4 ? "DEBATE_SKIPPED_ADAPTIVE_GATE" : null
}));

test("workforce intelligence reports role coverage without claiming factual truth", () => {
  const result = evaluateTeamIntelligence({ task, messages, steps });
  assert.equal(result.assessmentType, "deterministic_coverage_diagnostics");
  assert.equal(result.truthAssessment, "not_performed");
  assert.equal(result.modelCallsAdded, 0);
  assert.equal(result.debate.decision, "proceed");
  assert.equal(result.debate.optionalExchangeObserved, false);
  assert.equal(result.steps.skippedOptionalDebate, 2);
  assert.equal(result.roleCoverage.researcher.signalDetected, true);
  assert.equal(result.roleCoverage.analyst.signalDetected, true);
  assert.equal(result.roleCoverage.worker.signalDetected, true);
  assert.equal(result.roleCoverage.supervisor.signalDetected, true);
});

test("explicit CONTINUE marker and optional messages are recognized", () => {
  const result = evaluateTeamIntelligence({
    task,
    messages: messages.map(item => item.sequence_no === 2
      ? { ...item, content: "Critical challenge. MA_DEBATE_DECISION: CONTINUE" }
      : item).concat({ sequence_no: 3, role: "researcher", content: "Clarification with evidence." }),
    steps
  });
  assert.equal(result.debate.decision, "continue");
  assert.equal(result.debate.optionalExchangeObserved, true);
});

test("missing specialist turns and failed steps are surfaced as warnings", () => {
  const result = evaluateTeamIntelligence({
    task,
    messages: [{ sequence_no: 1, role: "researcher", content: "Only a source." }],
    steps: [{ sequence_no: 1, status: "failed" }]
  });
  assert.ok(result.warnings.includes("MISSING_ANALYST_CONTRIBUTION"));
  assert.ok(result.warnings.includes("MISSING_WORKER_CONTRIBUTION"));
  assert.ok(result.warnings.includes("TASK_HAS_FAILED_OR_BLOCKED_STEPS"));
  assert.equal(result.debate.decision, "missing_or_unrecognized");
});

test("input collections are bounded and malformed input is safe", () => {
  const result = evaluateTeamIntelligence({ task: {}, messages: "bad", steps: null });
  assert.equal(result.steps.total, 0);
  assert.equal(result.taskId, null);
  assert.equal(result.roleCoverage.researcher.present, false);
});
