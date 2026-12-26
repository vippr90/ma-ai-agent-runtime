-- Only administrator-verified task outcomes contribute to performance metrics.
CREATE TABLE IF NOT EXISTS verified_agent_outcomes (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  outcome TEXT NOT NULL CHECK (outcome IN ('success', 'partial', 'failure')),
  evidence_reference TEXT NOT NULL CHECK (length(evidence_reference) BETWEEN 8 AND 500),
  notes TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 1000),
  verified_by TEXT NOT NULL,
  verified_at TEXT NOT NULL,
  UNIQUE(task_id, agent_id)
);
CREATE INDEX IF NOT EXISTS idx_verified_agent_outcomes_agent_time ON verified_agent_outcomes(agent_id, verified_at DESC);
CREATE INDEX IF NOT EXISTS idx_verified_agent_outcomes_task ON verified_agent_outcomes(task_id);
