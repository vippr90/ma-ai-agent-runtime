-- MA Core task approval ledger migration 0003
-- Additive and safe to re-run. Does not alter existing task rows or task columns.
-- Apply only after validating on a disposable D1 clone and completing rollout gates.

CREATE TABLE IF NOT EXISTS task_approvals (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  step_id TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  input_sha256 TEXT NOT NULL CHECK(length(input_sha256) = 64),
  approval_token_hash TEXT NOT NULL UNIQUE CHECK(length(approval_token_hash) = 64),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK(status IN ('pending', 'approved', 'denied', 'expired', 'revoked')),
  requested_by TEXT NOT NULL,
  requested_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  decided_by TEXT,
  decided_at TEXT,
  decision_reason TEXT,
  UNIQUE(task_id, step_id)
);

CREATE INDEX IF NOT EXISTS task_approvals_pending_expiry
  ON task_approvals(status, expires_at);

CREATE INDEX IF NOT EXISTS task_approvals_task
  ON task_approvals(task_id, requested_at);
