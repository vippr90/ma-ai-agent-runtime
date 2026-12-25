-- Game Universe base schema (migration 0001)
CREATE TABLE IF NOT EXISTS games (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, platform TEXT NOT NULL, genre TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Đang phát hành', description TEXT NOT NULL, focus TEXT NOT NULL,
  official_url TEXT, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS articles (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, slug TEXT NOT NULL UNIQUE, category TEXT NOT NULL,
  platform TEXT NOT NULL, summary TEXT NOT NULL, body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'published', published_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_articles_slug ON articles(slug);
CREATE INDEX IF NOT EXISTS idx_articles_category ON articles(category);
