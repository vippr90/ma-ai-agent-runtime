-- MA Cloud Dispatcher migration 0002
-- Apply only after a verified D1 backup and after testing against a disposable database.
-- This migration is intentionally additive: it preserves all existing task rows.

ALTER TABLE tasks ADD COLUMN task_type TEXT NOT NULL DEFAULT 'generic';
ALTER TABLE tasks ADD COLUMN payload_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE tasks ADD COLUMN result_json TEXT;
ALTER TABLE tasks ADD COLUMN error_json TEXT;
ALTER TABLE tasks ADD COLUMN idempotency_key TEXT;
ALTER TABLE tasks ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tasks ADD COLUMN max_attempts INTEGER NOT NULL DEFAULT 3;
ALTER TABLE tasks ADD COLUMN lease_owner TEXT;
ALTER TABLE tasks ADD COLUMN lease_expires_at TEXT;
ALTER TABLE tasks ADD COLUMN started_at TEXT;
ALTER TABLE tasks ADD COLUMN completed_at TEXT;

CREATE UNIQUE INDEX tasks_idempotency_key_unique
  ON tasks(idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX tasks_dispatch_queue
  ON tasks(status, created_at);

CREATE INDEX tasks_expired_leases
  ON tasks(status, lease_expires_at);
