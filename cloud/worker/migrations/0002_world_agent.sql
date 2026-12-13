-- MA Digital Agent: world state and idempotent action ledger.
-- Apply only after reviewing the active Cloudflare plan and taking a database backup.
CREATE TABLE IF NOT EXISTS world_sessions (
  session_id TEXT PRIMARY KEY,
  world_id TEXT NOT NULL,
  player_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'paused', 'completed', 'revoked')),
  revision INTEGER NOT NULL DEFAULT 0,
  state_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_world_sessions_player
  ON world_sessions(player_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS world_actions (
  action_id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  expected_revision INTEGER NOT NULL,
  action_name TEXT NOT NULL,
  outcome_json TEXT,
  status TEXT NOT NULL CHECK (status IN ('accepted', 'completed', 'rejected', 'unknown')),
  created_at TEXT NOT NULL,
  completed_at TEXT,
  FOREIGN KEY (session_id) REFERENCES world_sessions(session_id)
);

CREATE INDEX IF NOT EXISTS idx_world_actions_session
  ON world_actions(session_id, created_at DESC);

CREATE TABLE IF NOT EXISTS world_checkpoints (
  checkpoint_id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  state_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (session_id) REFERENCES world_sessions(session_id)
);

CREATE INDEX IF NOT EXISTS idx_world_checkpoints_session
  ON world_checkpoints(session_id, revision DESC);
