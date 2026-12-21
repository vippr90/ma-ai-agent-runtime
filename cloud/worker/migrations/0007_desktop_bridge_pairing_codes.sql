CREATE TABLE IF NOT EXISTS desktop_bridge_pairing_codes (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_desktop_bridge_pairing_codes_expiry
  ON desktop_bridge_pairing_codes(expires_at, consumed_at);
