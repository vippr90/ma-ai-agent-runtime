-- MA Agent Registry & Permission Supervisor
ALTER TABLE agent_credentials ADD COLUMN agent_id TEXT;

CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('supervisor', 'researcher', 'analyst', 'worker')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'revoked')),
  daily_limit INTEGER NOT NULL DEFAULT 20 CHECK (daily_limit BETWEEN 1 AND 200),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  suspension_reason TEXT
);
CREATE INDEX IF NOT EXISTS idx_agents_status ON agents(status);
CREATE INDEX IF NOT EXISTS idx_agents_created_at ON agents(created_at DESC);

CREATE TABLE IF NOT EXISTS agent_usage (
  agent_id TEXT NOT NULL REFERENCES agents(id),
  usage_date TEXT NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 0 CHECK (request_count >= 0),
  PRIMARY KEY (agent_id, usage_date)
);
CREATE INDEX IF NOT EXISTS idx_agent_usage_date ON agent_usage(usage_date);

CREATE TABLE IF NOT EXISTS agent_security_events (
  id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL REFERENCES agents(id),
  event_type TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_security_events_agent_time ON agent_security_events(agent_id, created_at DESC);
