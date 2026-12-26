-- Durable, task-scoped transcript for the MA specialist team.
CREATE TABLE IF NOT EXISTS team_messages (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  sequence_no INTEGER NOT NULL,
  agent_id TEXT NOT NULL REFERENCES agents(id),
  role TEXT NOT NULL CHECK (role IN ('researcher', 'analyst', 'worker', 'supervisor')),
  message_type TEXT NOT NULL CHECK (message_type IN ('evidence_brief', 'critical_challenge', 'implementation_response', 'supervisor_adjudication')),
  content TEXT NOT NULL CHECK (length(content) <= 12000),
  created_at TEXT NOT NULL,
  UNIQUE(task_id, sequence_no)
);
CREATE INDEX IF NOT EXISTS idx_team_messages_task_sequence
  ON team_messages(task_id, sequence_no);
