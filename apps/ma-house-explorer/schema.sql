CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS project_assets (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  storage_key TEXT,
  asset_type TEXT NOT NULL DEFAULT 'floorplan',
  created_at TEXT NOT NULL,
  FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_assets_project ON project_assets(project_id);

CREATE TABLE IF NOT EXISTS project_levels (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  name TEXT NOT NULL,
  floor_index INTEGER NOT NULL DEFAULT 0,
  elevation_m REAL NOT NULL DEFAULT 0,
  ceiling_height_m REAL NOT NULL DEFAULT 3,
  created_at TEXT NOT NULL,
  FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_levels_project ON project_levels(project_id);

CREATE TABLE IF NOT EXISTS plan_elements (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  level_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  geometry_json TEXT NOT NULL,
  confidence REAL NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE,
  FOREIGN KEY(level_id) REFERENCES project_levels(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_elements_level ON plan_elements(level_id);

CREATE TABLE IF NOT EXISTS model_versions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  format TEXT NOT NULL DEFAULT 'glb',
  storage_key TEXT,
  status TEXT NOT NULL DEFAULT 'draft',
  created_at TEXT NOT NULL,
  FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_models_project ON model_versions(project_id);
