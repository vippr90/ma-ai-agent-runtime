-- Game Universe D1 schema (migration 0002)
CREATE TABLE IF NOT EXISTS characters (
  id TEXT PRIMARY KEY, game_id TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL,
  platform TEXT NOT NULL, description TEXT NOT NULL, source_url TEXT,
  verified_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(game_id) REFERENCES games(id)
);
CREATE INDEX IF NOT EXISTS idx_characters_game ON characters(game_id);
CREATE TABLE IF NOT EXISTS guides (
  id TEXT PRIMARY KEY, game_id TEXT NOT NULL, title TEXT NOT NULL, slug TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL, summary TEXT NOT NULL, body TEXT NOT NULL,
  game_version TEXT, source_url TEXT, status TEXT NOT NULL DEFAULT 'published',
  published_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(game_id) REFERENCES games(id)
);
CREATE TABLE IF NOT EXISTS news_sources (
  id TEXT PRIMARY KEY, game_id TEXT NOT NULL, name TEXT NOT NULL, url TEXT NOT NULL,
  source_type TEXT NOT NULL DEFAULT 'official',
  FOREIGN KEY(game_id) REFERENCES games(id)
);
CREATE TABLE IF NOT EXISTS news_items (
  id TEXT PRIMARY KEY, game_id TEXT NOT NULL, source_id TEXT NOT NULL, title TEXT NOT NULL,
  url TEXT NOT NULL, summary TEXT NOT NULL, published_at TEXT,
  verified_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft',
  FOREIGN KEY(game_id) REFERENCES games(id), FOREIGN KEY(source_id) REFERENCES news_sources(id)
);
