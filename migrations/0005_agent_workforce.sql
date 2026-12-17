-- MA Core workforce persistence and queue schema (design only).
-- Do not apply until D1 schema, eligibility, backups, and recovery gates pass.
-- No API keys, bearer tokens, or raw approval tokens belong in these tables.

CREATE TABLE IF NOT EXISTS worker_profiles (
  worker_id TEXT PRIMARY KEY,
  role TEXT NOT NULL,
  provider TEXT,
  model TEXT,
  profile_json TEXT NOT NULL DEFAULT '{}',
  task_count INTEGER NOT NULL DEFAULT 0 CHECK(task_count >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS worker_memory (
  memory_id TEXT PRIMARY KEY,
  worker_id TEXT NOT NULL REFERENCES worker_profiles(worker_id) ON DELETE CASCADE,
  memory_type TEXT NOT NULL,
  content_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS worker_memory_recent
  ON worker_memory(worker_id, created_at DESC);

CREATE TABLE IF NOT EXISTS worker_task_profiles (
  task_id TEXT NOT NULL,
  worker_id TEXT NOT NULL REFERENCES worker_profiles(worker_id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK(status IN ('queued', 'running', 'reviewing', 'needs_review', 'approved', 'rejected', 'completed', 'failed', 'cancelled')),
  task_json TEXT NOT NULL,
  result_json TEXT,
  review_json TEXT,
  error_json TEXT,
  started_at TEXT,
  completed_at TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK(attempt_count >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(worker_id, task_id)
);

CREATE INDEX IF NOT EXISTS worker_task_profiles_status
  ON worker_task_profiles(worker_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS workforce_queue (
  task_id TEXT PRIMARY KEY,
  worker_id TEXT NOT NULL REFERENCES worker_profiles(worker_id) ON DELETE CASCADE,
  task_json TEXT NOT NULL,
  result_json TEXT,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK(status IN ('queued', 'running', 'reviewing', 'needs_review', 'completed', 'failed', 'cancelled')),
  priority INTEGER NOT NULL DEFAULT 0,
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK(attempt_count >= 0),
  max_attempts INTEGER NOT NULL DEFAULT 3 CHECK(max_attempts BETWEEN 1 AND 10),
  lease_owner TEXT,
  lease_expires_at TEXT,
  last_error_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS workforce_queue_ready
  ON workforce_queue(status, priority DESC, created_at ASC);

CREATE INDEX IF NOT EXISTS workforce_queue_lease
  ON workforce_queue(status, lease_expires_at);
