-- Additive migration: capability eligibility gate.
-- Does not alter or delete existing MA Core tables or records.
CREATE TABLE IF NOT EXISTS capability_reviews (
  id TEXT PRIMARY KEY,
  capability_id TEXT NOT NULL,
  name TEXT NOT NULL,
  source_url TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'tool',
  decision TEXT NOT NULL CHECK (decision IN ('eligible', 'held', 'blocked')),
  reasons_json TEXT NOT NULL DEFAULT '[]',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  evaluated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_capability_reviews_capability
  ON capability_reviews(capability_id, evaluated_at DESC);
CREATE INDEX IF NOT EXISTS idx_capability_reviews_decision
  ON capability_reviews(decision, evaluated_at DESC);

CREATE TABLE IF NOT EXISTS capability_queue (
  capability_id TEXT PRIMARY KEY,
  review_id TEXT NOT NULL REFERENCES capability_reviews(id),
  priority INTEGER NOT NULL DEFAULT 100,
  queued_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_capability_queue_priority
  ON capability_queue(priority ASC, queued_at ASC);
