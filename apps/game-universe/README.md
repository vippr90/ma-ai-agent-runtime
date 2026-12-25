# Game Universe

Vietnamese-first gaming knowledge portal. Mobile is the primary platform; PC and Console are supported.

## Current deployment (0.2.0)
- Cloudflare Worker: `ma-game-universe`
- D1 database: `ma-game-universe-db` (dedicated; isolated from MA Core databases)
- Responsive mobile-first homepage
- Game directory with platform filters and official website links
- Knowledge library with category filters, search and article reader
- JSON APIs:
  - `GET /api/health`
  - `GET /api/games` (optional `platform`, `q`)
  - `GET /api/articles` (optional `category`, `platform`, `q`)
  - `GET /api/articles/:slug`
- Seed content: 8 game profiles and 6 evergreen knowledge articles
- No paid API, third-party runtime dependency, analytics tracker, user accounts or community submission feature

## Content integrity
Seed game records are directory entries with links to official game websites; they are not a live status feed. The articles are foundational educational material, not breaking news or version-specific guides. Before publishing game-specific stats, patch notes, tier lists or formulas, verify official developer/publisher sources, note the game version and publication/update date, and distinguish sourced facts from editorial analysis. Do not copy copyrighted game artwork or articles.

## Data model
- `games`: game directory metadata and official links
- `articles`: published educational articles and summaries

## Deployment
Worker source: `worker.js`
Cloudflare D1 binding: `DB`
