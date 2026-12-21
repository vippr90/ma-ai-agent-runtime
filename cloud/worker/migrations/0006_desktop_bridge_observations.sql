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
