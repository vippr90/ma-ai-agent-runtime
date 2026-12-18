-- MA Agent Task Orchestrator
ALTER TABLE tasks ADD COLUMN orchestrated INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tasks ADD COLUMN config_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE tasks ADD COLUMN result_summary TEXT;
ALTER TABLE tasks ADD COLUMN lease_until TEXT;

CREATE TABLE IF NOT EXISTS task_steps (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  sequence_no INTEGER NOT NULL,
  agent_id TEXT NOT NULL REFERENCES agents(id),
  instruction TEXT NOT NULL,
  depends_on_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','completed','failed','blocked')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  output_json TEXT,
  error_code TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(task_id, sequence_no)
);
CREATE INDEX IF NOT EXISTS idx_task_steps_task_sequence ON task_steps(task_id, sequence_no);
CREATE INDEX IF NOT EXISTS idx_task_steps_status ON task_steps(status);
