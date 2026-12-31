# MA CHESS

Cloud-first browser chess MVP.

## Current milestone (0.1.0)
- Responsive 8×8 chessboard
- Legal move generation and validation via chess.js
- Check, checkmate, stalemate and draw detection
- Castling, en passant and promotion (queen default)
- Move history, undo, restart and board flip
- Cloudflare Worker hosting; no local PC runtime required

## Architecture
- `worker.js`: Cloudflare Worker serving the browser application and health endpoint.
- Browser chess rules: `chess.js` 1.4.0 loaded as an ES module from esm.sh.
- UI: lightweight HTML/CSS/JavaScript, responsive for desktop and mobile.

## Run
Deploy `worker.js` as an ES module Worker with compatibility date `2026-12-31`.
- `/` — game
- `/api/health` — JSON health check

## Roadmap
1. Stockfish WebAssembly opponent and difficulty controls.
2. Analysis panel with evaluation and best-move explanation.
3. Opening lessons and endgame practice.
4. PGN import/export and persistent game library.
5. Online multiplayer only after a free-tier and security review.

## License and attribution
The application code in this folder is MIT-licensed. Chess rules are provided by [chess.js](https://github.com/jhlywa/chess.js), BSD-2-Clause. The app loads that library from esm.sh at runtime. Stockfish is not included in this milestone.
