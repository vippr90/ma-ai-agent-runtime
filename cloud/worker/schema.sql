PRAGMA foreign_keys = ON;

-- Canonical bootstrap schema. Keep this file in sync with every production
-- migration so a fresh D1 database can run all deployed Workers.
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'blocked', 'completed', 'failed', 'cancelled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  idempotency_key TEXT,
  payload_json TEXT NOT NULL DEFAULT '{}',
  result_json TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  max_attempts INTEGER NOT NULL DEFAULT 5 CHECK (max_attempts >= 1),
  lease_owner TEXT,
  lease_expires_at TEXT,
  next_attempt_at TEXT,
  last_error TEXT,
  started_at TEXT,
  completed_at TEXT,
  orchestrated INTEGER NOT NULL DEFAULT 0,
  config_json TEXT NOT NULL DEFAULT '{}',
  result_summary TEXT,
  lease_until TEXT,
  lease_token TEXT
);
CREATE INDEX IF NOT EXISTS idx_tasks_created_at ON tasks(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
CREATE INDEX IF NOT EXISTS idx_tasks_recovery ON tasks(status, lease_expires_at);
CREATE INDEX IF NOT EXISTS idx_tasks_due ON tasks(status, next_attempt_at, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_idempotency_key
  ON tasks(idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS task_attempts (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  attempt_no INTEGER NOT NULL,
  lease_owner TEXT NOT NULL,
  status TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  error TEXT,
  result_json TEXT,
  UNIQUE(task_id, attempt_no)
);
CREATE INDEX IF NOT EXISTS idx_task_attempts_task ON task_attempts(task_id, attempt_no);

CREATE TABLE IF NOT EXISTS memory (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL DEFAULT 'general',
  content TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_memory_created_at ON memory(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_memory_category ON memory(category);

CREATE TABLE IF NOT EXISTS memory_associations (
  memory_id TEXT NOT NULL REFERENCES memory(id) ON DELETE CASCADE,
  related_memory_id TEXT NOT NULL REFERENCES memory(id) ON DELETE CASCADE,
  score REAL NOT NULL CHECK (score >= 0 AND score <= 1),
  created_at TEXT NOT NULL,
  PRIMARY KEY (memory_id, related_memory_id),
  CHECK (memory_id <> related_memory_id)
);
CREATE INDEX IF NOT EXISTS idx_memory_associations_related
  ON memory_associations(related_memory_id, score DESC);
CREATE INDEX IF NOT EXISTS idx_memory_associations_score
  ON memory_associations(memory_id, score DESC);


CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_created_at ON events(created_at DESC);

CREATE TABLE IF NOT EXISTS system_incidents (
  id TEXT PRIMARY KEY,
  fingerprint TEXT NOT NULL UNIQUE,
  source TEXT NOT NULL,
  error_code TEXT NOT NULL,
  category TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('warning', 'high', 'critical')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged', 'resolved')),
  occurrences INTEGER NOT NULL DEFAULT 1 CHECK (occurrences >= 1),
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  context_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_system_incidents_status_severity
  ON system_incidents(status, severity, last_seen_at DESC);

CREATE TABLE IF NOT EXISTS ai_runs (
  id TEXT PRIMARY KEY,
  prompt_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('complete', 'partial', 'failed')),
  requested INTEGER NOT NULL,
  succeeded INTEGER NOT NULL,
  result_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_runs_created_at ON ai_runs(created_at DESC);

CREATE TABLE IF NOT EXISTS agent_credentials (
  id TEXT PRIMARY KEY,
  agent_id TEXT,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  scopes_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_agent_credentials_created_at ON agent_credentials(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_credentials_expiry ON agent_credentials(expires_at);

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

CREATE TABLE IF NOT EXISTS github_candidates (
  full_name TEXT PRIMARY KEY,
  description TEXT NOT NULL DEFAULT '',
  html_url TEXT,
  stars INTEGER NOT NULL DEFAULT 0,
  forks INTEGER NOT NULL DEFAULT 0,
  language TEXT,
  license_spdx TEXT,
  license_name TEXT,
  pushed_at TEXT,
  updated_at TEXT,
  archived INTEGER NOT NULL DEFAULT 0,
  topics_json TEXT NOT NULL DEFAULT '[]',
  search_query TEXT NOT NULL DEFAULT '',
  fetched_at TEXT NOT NULL,
  review_status TEXT NOT NULL DEFAULT 'unreviewed',
  review_notes TEXT NOT NULL DEFAULT '',
  integration_status TEXT NOT NULL DEFAULT 'not_integrated'
);
CREATE INDEX IF NOT EXISTS idx_github_candidates_fetched ON github_candidates(fetched_at DESC);
CREATE INDEX IF NOT EXISTS idx_github_candidates_stars ON github_candidates(stars DESC);

CREATE TABLE IF NOT EXISTS skill_registry (
  id TEXT NOT NULL,
  version TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  roles_json TEXT NOT NULL,
  source_url TEXT NOT NULL,
  license TEXT NOT NULL,
  manifest_json TEXT NOT NULL,
  manifest_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  submitted_by TEXT NOT NULL,
  reviewed_by TEXT,
  review_reason TEXT,
  created_at TEXT NOT NULL,
  reviewed_at TEXT,
  PRIMARY KEY (id, version)
);
CREATE INDEX IF NOT EXISTS idx_skill_registry_status ON skill_registry(status, created_at DESC);


CREATE TABLE IF NOT EXISTS desktop_bridge_devices (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
  created_at TEXT NOT NULL,
  last_seen_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_desktop_bridge_devices_status ON desktop_bridge_devices(status);
CREATE TABLE IF NOT EXISTS desktop_bridge_commands (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES desktop_bridge_devices(id),
  tool_name TEXT NOT NULL,
  arguments_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','completed','failed','expired')),
  created_at TEXT NOT NULL,
  started_at TEXT,
  completed_at TEXT,
  expires_at TEXT NOT NULL,
  result_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_desktop_bridge_commands_poll ON desktop_bridge_commands(device_id,status,created_at);


-- One-time PC pairing window. Existing installations add expires_at via migration.
CREATE TABLE IF NOT EXISTS desktop_bridge_pairing_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  consumed INTEGER NOT NULL DEFAULT 0 CHECK (consumed IN (0,1)),
  consumed_at TEXT,
  expires_at TEXT NOT NULL
);
INSERT OR IGNORE INTO desktop_bridge_pairing_state (id, consumed, expires_at) VALUES (1, 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+30 minutes'));


-- Short-lived visual channel: retain only the latest screenshot per paired device.
CREATE TABLE IF NOT EXISTS desktop_bridge_observations (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES desktop_bridge_devices(id) ON DELETE CASCADE,
  command_id TEXT NOT NULL REFERENCES desktop_bridge_commands(id) ON DELETE CASCADE,
  mime_type TEXT NOT NULL CHECK (mime_type = 'image/jpeg'),
  image_base64 TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  byte_length INTEGER NOT NULL CHECK (byte_length > 0 AND byte_length <= 286720),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_desktop_bridge_observations_device
  ON desktop_bridge_observations(device_id, created_at DESC);


-- Short-lived one-time codes for safe local PC bootstrap without exposing admin secrets.
CREATE TABLE IF NOT EXISTS desktop_bridge_pairing_codes (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_desktop_bridge_pairing_codes_expiry
  ON desktop_bridge_pairing_codes(expires_at, consumed_at);

-- Optional semantic vectors; legacy memory rows remain valid without embeddings.
CREATE TABLE IF NOT EXISTS memory_embeddings (
  memory_id TEXT PRIMARY KEY REFERENCES memory(id) ON DELETE CASCADE,
  model TEXT NOT NULL,
  embedding_json TEXT NOT NULL,
  dimensions INTEGER NOT NULL CHECK (dimensions = 1024),
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_memory_embeddings_model ON memory_embeddings(model);


-- Short-lived anonymous MCP registry-search rate-limit counters.
-- Client addresses are stored only as SHA-256 hashes and expired buckets are pruned on use.
CREATE TABLE IF NOT EXISTS public_mcp_rate_limits (
  client_hash TEXT PRIMARY KEY,
  window_started_at INTEGER NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 0 CHECK (request_count >= 0)
);
CREATE INDEX IF NOT EXISTS idx_public_mcp_rate_limits_window
  ON public_mcp_rate_limits(window_started_at);


-- Admin-governed catalog of official MCP metadata. Approval does not authorize execution.
CREATE TABLE IF NOT EXISTS mcp_registry (
  server_name TEXT NOT NULL,
  version TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  remotes_json TEXT NOT NULL DEFAULT '[]',
  source_url TEXT NOT NULL,
  manifest_hash TEXT NOT NULL,
  trust_status TEXT NOT NULL DEFAULT 'unverified' CHECK (trust_status IN ('unverified', 'approved', 'blocked')),
  review_reason TEXT,
  reviewed_at TEXT,
  discovered_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  connection_status TEXT NOT NULL DEFAULT 'not_connected' CHECK (connection_status IN ('not_connected', 'connected', 'disabled')),
  PRIMARY KEY (server_name, version)
);
CREATE INDEX IF NOT EXISTS idx_mcp_registry_trust_updated
  ON mcp_registry(trust_status, updated_at DESC);


-- Private catalog for reviewed MCP metadata. Trust approval never implies a live connection.
CREATE TABLE IF NOT EXISTS mcp_registry (
  server_name TEXT NOT NULL,
  version TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  remotes_json TEXT NOT NULL DEFAULT '[]',
  source_url TEXT NOT NULL,
  manifest_hash TEXT NOT NULL,
  trust_status TEXT NOT NULL DEFAULT 'unverified' CHECK (trust_status IN ('unverified', 'approved', 'blocked')),
  review_reason TEXT,
  reviewed_at TEXT,
  discovered_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  connection_status TEXT NOT NULL DEFAULT 'not_connected' CHECK (connection_status IN ('not_connected', 'connected', 'disabled')),
  PRIMARY KEY (server_name, version)
);
CREATE INDEX IF NOT EXISTS idx_mcp_registry_trust_updated
  ON mcp_registry(trust_status, updated_at DESC);


-- Runtime state is separate from reviewed metadata so connection attempts can be audited.
CREATE TABLE IF NOT EXISTS mcp_registry_connections (
  server_name TEXT NOT NULL,
  version TEXT NOT NULL,
  runtime_id TEXT NOT NULL,
  connection_state TEXT NOT NULL DEFAULT 'never_connected' CHECK (connection_state IN ('never_connected', 'connecting', 'ready', 'authenticating', 'failed', 'disconnected', 'metadata_changed')),
  last_error TEXT,
  connected_at TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (server_name, version)
);
CREATE TABLE IF NOT EXISTS mcp_registry_tools (
  server_name TEXT NOT NULL,
  version TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  input_schema_json TEXT NOT NULL,
  annotations_json TEXT NOT NULL DEFAULT '{}',
  tool_hash TEXT NOT NULL,
  approval_status TEXT NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending', 'approved', 'blocked')),
  last_discovered_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (server_name, version, tool_name)
);
CREATE INDEX IF NOT EXISTS idx_mcp_registry_tools_approval
  ON mcp_registry_tools(server_name, version, approval_status);
