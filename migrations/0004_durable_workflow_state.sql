-- MA Core durable workflow state migration 0004
-- Additive only. Safe to re-run. Does not alter existing task rows.
-- Store plans and per-step outcomes so a cloud executor can resume after restart.
-- Never store credentials or raw approval tokens in these tables.

CREATE TABLE IF NOT EXISTS task_execution_state (
  task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
  plan_version INTEGER NOT NULL DEFAULT 1 CHECK(plan_version > 0),
  current_step INTEGER NOT NULL DEFAULT 0 CHECK(current_step >= 0),
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK(status IN ('queued', 'running', 'awaiting_approval', 'blocked', 'completed', 'failed', 'cancelled')),
  plan_json TEXT NOT NULL,
  context_json TEXT NOT NULL DEFAULT '{}',
  state_version INTEGER NOT NULL DEFAULT 0 CHECK(state_version >= 0),
  lease_owner TEXT,
  lease_expires_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS task_steps (
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  step_index INTEGER NOT NULL CHECK(step_index > 0),
  tool_name TEXT NOT NULL,
  input_json TEXT NOT NULL DEFAULT '{}',
  input_sha256 TEXT NOT NULL CHECK(length(input_sha256) = 64),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK(status IN ('pending', 'running', 'awaiting_approval', 'blocked', 'completed', 'failed', 'skipped', 'needs_reconciliation')),
  approval_id TEXT REFERENCES task_approvals(id) ON DELETE SET NULL,
  result_json TEXT,
  error_json TEXT,
  idempotency_key TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK(attempt_count >= 0),
  started_at TEXT,
  completed_at TEXT,
  PRIMARY KEY(task_id, step_index),
  UNIQUE(task_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS task_execution_status_lease
  ON task_execution_state(status, lease_expires_at);

CREATE INDEX IF NOT EXISTS task_steps_status
  ON task_steps(task_id, status, step_index);
