-- Durable Skill revocation/quarantine state and bounded security event trail.
-- Additive only; apply remotely only after existing D1 schema and billing gates pass.
CREATE TABLE IF NOT EXISTS skill_security_state (
  skill_id TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK(status IN ('active', 'quarantined', 'revoked')),
  reason TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  quarantined_at TEXT
);

CREATE TABLE IF NOT EXISTS skill_security_events (
  event_id TEXT PRIMARY KEY,
  skill_id TEXT NOT NULL,
  worker_id TEXT NOT NULL DEFAULT 'unknown',
  severity TEXT NOT NULL CHECK(severity IN ('policy', 'critical')),
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS skill_security_events_recent
  ON skill_security_events(skill_id, created_at DESC);
