# Game Universe

Vietnamese-first gaming knowledge portal. Mobile is the primary platform; PC and Console are supported.

## Current deployment (0.3.0)
- Cloudflare Worker: `ma-game-universe`
- Dedicated D1 database: `ma-game-universe-db`, isolated from MA Core databases
- Responsive homepage, game directory, visible character index, guide library, search and platform/category filters
- Seed data: 8 game profiles, 7 character profiles, 6 evergreen articles and 3 game-specific starter guides
- Official publisher/developer source registry; news items are only displayed after editorial verification
- Read APIs:
  - `GET /api/health`
  - `GET /api/games` (optional `platform`, `q`)
  - `GET /api/articles` and `GET /api/articles/:slug`
  - `GET /api/characters` (optional `game_id`, `q`)
  - `GET /api/guides` and `GET /api/guides/:slug`
  - `GET /api/news` (published + verified items only)
- No paid API, third-party runtime dependency, analytics tracker, or public write endpoint

## Content integrity
Game and character directory entries are starting records, not a live game-data feed. Starter guides are general and intentionally avoid claiming patch-specific numbers. Before publishing stats, patch notes, tier lists or formulas, verify official developer/publisher sources, note game version and publication/update date, and distinguish sourced facts from editorial analysis. Do not copy copyrighted game artwork or articles.

## Data model
`games`, `articles`, `characters`, `guides`, `news_sources`, `news_items`.
The news table starts empty by design; no unverified or invented breaking news is published.

## Deployment
Worker source: `worker.js`; D1 binding: `DB`.
Schema for character, guide and news tables: `0002-content-expansion.sql`.
