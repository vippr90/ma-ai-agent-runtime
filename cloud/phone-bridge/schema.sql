PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS phone_devices (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'android',
  app_version TEXT NOT NULL DEFAULT '0.1.0',
  token_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','paused','revoked')),
  last_seen_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_phone_devices_status ON phone_devices(status);

CREATE TABLE IF NOT EXISTS phone_commands (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES phone_devices(id),
  action TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'awaiting_approval'
    CHECK (status IN ('awaiting_approval','queued','delivered','completed','failed','cancelled','expired')),
  requested_by TEXT NOT NULL,
  approved_by TEXT,
  created_at TEXT NOT NULL,
  approved_at TEXT,
  delivered_at TEXT,
  expires_at TEXT NOT NULL,
  completed_at TEXT,
  result_json TEXT,
  error_code TEXT
);
CREATE INDEX IF NOT EXISTS idx_phone_commands_device_status
  ON phone_commands(device_id,status,created_at);
CREATE INDEX IF NOT EXISTS idx_phone_commands_expiry
  ON phone_commands(status,expires_at);

CREATE TABLE IF NOT EXISTS phone_bridge_events (
  id TEXT PRIMARY KEY,
  device_id TEXT,
  command_id TEXT,
  event_type TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_phone_bridge_events_created
  ON phone_bridge_events(created_at DESC);
