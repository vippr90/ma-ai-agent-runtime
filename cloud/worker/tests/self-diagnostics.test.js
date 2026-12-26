import test from "node:test";
import assert from "node:assert/strict";
import { runSelfDiagnostics, summarizeDiagnostics } from "../src/self-diagnostics.js";

test("diagnostics report healthy when required tables and checks are clean", () => {
  const report = summarizeDiagnostics({
    tables: ["agents", "tasks", "task_steps", "memory", "events", "agent_credentials", "agent_security_events", "ai_runs", "memory_associations"],
    taskStatuses: { completed: 4 },
    counts: { agents: 2, tasks: 4 },
    staleTasks: 0,
    suspendedAgents: 0
  });
  assert.equal(report.status, "healthy");
  assert.deepEqual(report.checks.requiredTables.missing, []);
});

test("diagnostics degrade when a required table is missing", () => {
  const report = summarizeDiagnostics({ tables: ["agents", "tasks"] });
  assert.equal(report.status, "degraded");
  assert.ok(report.checks.requiredTables.missing.includes("memory"));
});

test("diagnostics warn on stale leases and failed tasks without claiming failure", () => {
  const report = summarizeDiagnostics({
    tables: ["agents", "tasks", "task_steps", "memory", "events"],
    taskStatuses: { failed: 2 },
    staleTasks: 1,
    suspendedAgents: 1
  });
  assert.equal(report.status, "warning");
  assert.deepEqual(report.warnings.map(item => item.code), [
    "OPTIONAL_TABLES_MISSING", "STALE_TASK_LEASES", "FAILED_TASKS_PRESENT", "SUSPENDED_AGENTS_PRESENT"
  ]);
});

test("missing D1 binding is reported without throwing", async () => {
  const report = await runSelfDiagnostics({});
  assert.equal(report.status, "degraded");
  assert.equal(report.errors[0].code, "D1_BINDING_MISSING");
});

test("live diagnostics read only known tables and return bounded status data", async () => {
  const tables = ["agents", "tasks", "task_steps", "memory", "events", "agent_credentials", "agent_security_events", "ai_runs", "memory_associations"];
  const db = {
    prepare(sql) {
      return {
        bind() { return this; },
        async all() {
          if (sql.includes("sqlite_master")) return { results: tables.map(name => ({ name })) };
          if (sql.includes("GROUP BY status")) return { results: [{ status: "queued", count: 2 }, { status: "failed", count: 1 }] };
          return { results: [] };
        },
        async first() {
          if (sql.includes("lease_until")) return { count: 1 };
          if (sql.includes("status = 'suspended'")) return { count: 0 };
          return { count: 3 };
        }
      };
    }
  };
  const report = await runSelfDiagnostics({ DB: db });
  assert.equal(report.status, "warning");
  assert.equal(report.checks.databaseCounts.memory, 3);
  assert.equal(report.checks.staleTaskLeases, 1);
  assert.equal(report.checks.taskStatuses.failed, 1);
});
