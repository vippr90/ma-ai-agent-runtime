import { classifyIncident } from "./error-intelligence.js";

const PLAYBOOKS = Object.freeze({
  INTERNAL_ERROR: {
    component: "Worker request handler",
    hypothesis: "An unhandled exception occurred while processing the recorded route.",
    alternatives: ["A missing or incompatible binding", "A database query or schema mismatch", "An unexpected input or state transition"],
    evidence: ["Correlate the incident timestamp with the deployment and sanitized route.", "Reproduce with synthetic data outside production.", "Inspect the relevant Worker trace without copying secrets or request bodies."],
    repair: ["Isolate the failing handler and identify the first failing operation.", "Add a regression test for the reproduced failure.", "Apply the smallest correction in a separate branch."],
    verify: ["Run the full Node.js test matrix.", "Run the Cloudflare Worker dry-run.", "Confirm the regression test fails before and passes after the patch."],
    rollback: "Revert the isolated patch or redeploy the last known-good Worker version; preserve D1 data."
  },
  PROVIDER_FAILURE: {
    component: "AI provider adapter",
    hypothesis: "A configured provider failed, timed out, or returned an unusable response.",
    alternatives: ["Provider outage or rate limiting", "Model or endpoint configuration drift", "Network timeout or malformed provider response"],
    evidence: ["Check provider status and sanitized failure category.", "Compare provider configuration metadata without exposing credentials.", "Determine whether the failed operation had external side effects."],
    repair: ["Keep failed providers isolated from successful providers.", "Correct only the affected model or endpoint after evidence confirms the cause.", "Do not replay non-idempotent tools or external actions."],
    verify: ["Test the provider adapter with mocked response and timeout.", "Verify quorum and partial-failure behavior.", "Run regression tests without requiring a paid provider call."],
    rollback: "Restore the previous provider configuration; never rotate or reveal credentials automatically."
  },
  TASK_STEP_FAILURE: {
    component: "Task orchestrator",
    hypothesis: "A task step failed; the incident record alone cannot distinguish provider failure from step logic failure.",
    alternatives: ["Provider timeout or rejection", "Invalid task plan or dependency state", "Worker interruption or lease loss"],
    evidence: ["Inspect task and step status using authorized admin views.", "Compare lease timestamps and dependency completion state.", "Reproduce with a synthetic task and mocked provider."],
    repair: ["Correct the failing step or plan validation only after reproduction.", "Add a regression case for the exact failure state.", "Retry only when the operation is explicitly idempotent."],
    verify: ["Test task success, failure, cancellation and lease-expiry paths.", "Verify lease fencing prevents stale workers from committing.", "Confirm no external side effect is duplicated."],
    rollback: "Revert the code patch; leave task outputs and external side effects unchanged."
  },
  D1_BINDING_MISSING: {
    component: "Cloudflare Worker deployment configuration",
    hypothesis: "A required D1 binding was unavailable to the deployed Worker.",
    alternatives: ["Binding name mismatch", "Wrong Worker environment or deployment target", "Deployment configuration drift"],
    evidence: ["Compare deployed binding names with wrangler.toml.", "Check deployment dry-run and metadata.", "Verify the D1 database identifier without exposing tokens."],
    repair: ["Correct the binding declaration in version control.", "Validate the target environment before deployment.", "Never create, delete or replace production databases automatically."],
    verify: ["Run Wrangler dry-run against the intended environment.", "Verify a read-only health query.", "Confirm existing D1 tables remain intact."],
    rollback: "Restore the previous known-good Worker configuration; do not mutate or replace D1."
  },
  SELF_HEALING_QUERY_FAILED: {
    component: "D1 self-healing reconciler",
    hypothesis: "The bounded reconciliation query or atomic D1 batch failed.",
    alternatives: ["D1 transient availability issue", "Schema version mismatch", "SQL or batch constraint failure"],
    evidence: ["Check D1 availability and applied migration version.", "Reproduce against a disposable test database.", "Inspect sanitized operation status; never export production rows for debugging."],
    repair: ["Fix the query or migration in an isolated branch.", "Keep the repair bounded and transactional.", "Do not retry providers or replay external actions."],
    verify: ["Test clean, repairable and degraded database states.", "Verify row limits and atomic batch behavior.", "Run migration and Worker dry-run checks."],
    rollback: "Revert reconciler code; preserve existing rows and migration history."
  },
  INCIDENT_WRITE_FAILED: {
    component: "Incident registry",
    hypothesis: "The incident could not be persisted to D1.",
    alternatives: ["D1 availability issue", "Schema or index mismatch", "Write constraint or quota failure"],
    evidence: ["Check incident table and migration version.", "Verify D1 health with a read-only query.", "Review sanitized Worker operation status."],
    repair: ["Restore schema compatibility or D1 availability.", "Keep incident capture best-effort so it cannot mask the original failure.", "Never delete incident history automatically."],
    verify: ["Test successful, duplicate and failed incident writes.", "Confirm the original request error remains safely handled.", "Verify incident deduplication."],
    rollback: "Revert incident-writer code or migration only; retain existing incident rows."
  },
  INCIDENT_READ_FAILED: {
    component: "Incident registry",
    hypothesis: "The incident list query failed or the stored incident schema is incompatible.",
    alternatives: ["D1 transient error", "Migration not applied", "Unexpected stored row shape"],
    evidence: ["Check migration status and table/index presence.", "Run a read-only query in the test database.", "Verify the API returns its safe degraded response."],
    repair: ["Correct the query or migration in an isolated branch.", "Keep the endpoint bounded and read-only.", "Do not expose raw database errors to API clients."],
    verify: ["Test empty, populated, malformed-context and D1-failure cases.", "Confirm listing does not modify incident content.", "Run full CI and Worker dry-run."],
    rollback: "Revert the read-path change; preserve all incident records."
  }
});

function safeContext(raw) {
  let context = {};
  try { context = typeof raw === "string" ? JSON.parse(raw) : raw || {}; } catch { context = {}; }
  const result = {};
  if (typeof context.component === "string") result.component = context.component.replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 60);
  if (typeof context.route === "string") result.route = context.route.split("?")[0]
    .replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, ":id").replace(/\/[0-9]{4,}(?=\/|$)/g, "/:id").slice(0, 120);
  if (typeof context.method === "string" && /^[A-Z]{3,10}$/.test(context.method)) result.method = context.method;
  return result;
}

export function buildRepairPlan(incident = {}) {
  const classification = classifyIncident({ source: incident.source, code: incident.error_code || incident.code });
  const playbook = PLAYBOOKS[classification.code] || {
    component: "Unclassified component",
    hypothesis: "Available metadata is insufficient to identify a root cause.",
    alternatives: ["A runtime defect", "A dependency or provider failure", "A configuration or data-state issue"],
    evidence: ["Reproduce with synthetic inputs.", "Collect only sanitized component, status and timestamp evidence.", "Identify the first failing operation before proposing a change."],
    repair: ["Do not guess at a code change.", "Create a minimal regression test from the reproduced failure.", "Prepare a narrowly scoped patch in an isolated branch."],
    verify: ["Run the complete test suite.", "Run the Worker dry-run.", "Independently challenge the proposed root cause and patch."],
    rollback: "Discard the isolated patch and leave production state unchanged."
  };
  return Object.freeze({
    schemaVersion: 1,
    incidentId: String(incident.id || "").slice(0, 64),
    classification,
    diagnosis: {
      component: playbook.component,
      primaryHypothesis: playbook.hypothesis,
      confidence: "low",
      alternativeHypotheses: [...playbook.alternatives],
      evidenceRequired: [...playbook.evidence]
    },
    remediation: { steps: [...playbook.repair], verificationGates: [...playbook.verify], rollback: playbook.rollback },
    context: safeContext(incident.context_json),
    occurrenceCount: Math.max(0, Math.min(1_000_000, Number(incident.occurrences) || 0)),
    execution: {
      mode: "advisory-only", automaticPatch: false, productionMutation: false, deploymentAllowed: false,
      reason: "A human-reviewed isolated patch and independent verification are required."
    }
  });
}

/** Structural safety gate for plans; this does not prove that a code patch is correct. */
export function verifyRepairPlan(plan) {
  const failures = [];
  if (plan?.schemaVersion !== 1) failures.push("PLAN_SCHEMA_INVALID");
  if (!plan?.incidentId) failures.push("INCIDENT_ID_MISSING");
  if (!plan?.diagnosis?.primaryHypothesis || !Array.isArray(plan?.diagnosis?.evidenceRequired) || !plan.diagnosis.evidenceRequired.length) failures.push("DIAGNOSIS_EVIDENCE_MISSING");
  if (!Array.isArray(plan?.remediation?.steps) || !plan.remediation.steps.length) failures.push("REMEDIATION_STEPS_MISSING");
  if (!Array.isArray(plan?.remediation?.verificationGates) || plan.remediation.verificationGates.length < 2) failures.push("VERIFICATION_GATES_INCOMPLETE");
  if (typeof plan?.remediation?.rollback !== "string" || !plan.remediation.rollback) failures.push("ROLLBACK_PLAN_MISSING");
  if (plan?.execution?.mode !== "advisory-only" || plan?.execution?.automaticPatch !== false || plan?.execution?.productionMutation !== false || plan?.execution?.deploymentAllowed !== false) failures.push("EXECUTION_POLICY_VIOLATION");
  return { status: failures.length ? "rejected" : "passed", failures, checked: ["schema", "evidence", "remediation", "verification", "rollback", "execution-policy"] };
}
