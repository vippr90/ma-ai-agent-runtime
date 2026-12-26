import test from "node:test";
import assert from "node:assert/strict";
import { classifyIncident, listIncidents, recordIncident } from "../src/error-intelligence.js";

test("classification maps known errors to bounded, non-executable repair guidance", () => {
  const result = classifyIncident({ source: "Worker.Fetch", code: "D1_BINDING_MISSING" });
  assert.equal(result.source, "worker.fetch");
  assert.equal(result.severity, "critical");
  assert.equal(result.automaticAction, "none");
  assert.match(result.recommendation, /bindings/);
});

test("unknown error codes are normalized without exposing their original value", () => {
  const result = classifyIncident({ source: "api", code: "token=secret-value" });
  assert.equal(result.code, "UNKNOWN_ERROR");
  assert.equal(result.source, "api");
});

test("recording stores only an allowlisted context and never raw error text", async () => {
  let statement, args;
  const db = { prepare(sql) { statement = sql; return { bind(...values) { args = values; return { async run() { return { success: true }; } }; } }; } };
  const result = await recordIncident({ DB: db }, {
    source: "worker.fetch",
    code: "INTERNAL_ERROR",
    context: { route: "/api/tasks/123456789", method: "POST", component: "router", secret: "do-not-store", message: "private prompt" }
  });
  assert.equal(result.status, "recorded");
  assert.match(statement, /ON CONFLICT\(fingerprint\) DO UPDATE/);
  assert.equal(args.length, 9);
  assert.equal(args[8], JSON.stringify({ component: "router", route: "/api/tasks/:id", method: "POST" }));
  assert.doesNotMatch(JSON.stringify(args), /do-not-store|private prompt/);
});

test("incident storage fails closed when D1 is unavailable", async () => {
  const result = await recordIncident({}, { source: "worker", code: "INTERNAL_ERROR" });
  assert.equal(result.status, "unavailable");
});

test("incident listing is bounded and returns rule-based recommendations", async () => {
  let sql, args;
  const db = { prepare(value) { sql = value; return { bind(...values) { args = values; return { async all() { return { results: [{
    id: "incident-id", source: "worker.fetch", error_code: "INTERNAL_ERROR", category: "runtime",
    severity: "high", status: "open", occurrences: 3, first_seen_at: "2026-12-27T00:00:00.000Z",
    last_seen_at: "2026-12-27T00:01:00.000Z", context_json: JSON.stringify({ route: "/api/health", method: "GET", secret: "x" })
  }] }; } }; } }; } };
  const report = await listIncidents({ DB: db }, { limit: 500 });
  assert.equal(args[0], 100);
  assert.match(sql, /status != 'resolved'/);
  assert.equal(report.summary.high, 1);
  assert.equal(report.incidents[0].recommendation.length > 0, true);
  assert.deepEqual(report.incidents[0].context, { route: "/api/health", method: "GET" });
});

test("incident listing returns a safe degraded response on database errors", async () => {
  const report = await listIncidents({ DB: { prepare() { throw new Error("private"); } } });
  assert.equal(report.status, "degraded");
  assert.deepEqual(report.errors, ["INCIDENT_READ_FAILED"]);
});
