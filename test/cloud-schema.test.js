import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const schemaUrl = new URL("../cloud/worker/schema.sql", import.meta.url);

test("canonical D1 bootstrap schema covers every deployed Core data subsystem", async () => {
  const sql = await readFile(schemaUrl, "utf8");
  for (const table of [
    "tasks",
    "task_attempts",
    "task_steps",
    "agents",
    "agent_credentials",
    "agent_usage",
    "agent_security_events",
    "memory",
    "events",
    "ai_runs",
    "github_candidates",
    "skill_registry"
  ]) {
    assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}\\b`), `missing table: ${table}`);
  }
});

test("canonical task schema supports durable claims, leases, retry and recovery", async () => {
  const sql = await readFile(schemaUrl, "utf8");
  for (const column of [
    "idempotency_key",
    "payload_json",
    "attempt_count",
    "max_attempts",
    "lease_owner",
    "lease_expires_at",
    "next_attempt_at",
    "last_error",
    "started_at",
    "completed_at",
    "lease_until",
    "lease_token"
  ]) {
    assert.match(sql, new RegExp(`\\b${column}\\b`), `missing task column: ${column}`);
  }
  assert.match(sql, /CREATE INDEX IF NOT EXISTS idx_tasks_recovery/);
  assert.match(sql, /CREATE INDEX IF NOT EXISTS idx_tasks_due/);
});

test("canonical schema includes skill governance and GitHub catalog review metadata", async () => {
  const sql = await readFile(schemaUrl, "utf8");
  for (const field of ["manifest_hash", "review_status", "integration_status", "license_spdx"]) {
    assert.match(sql, new RegExp(`\\b${field}\\b`), `missing catalog field: ${field}`);
  }
});
