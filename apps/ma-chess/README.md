# MA CHESS

Cloud-first browser chess MVP with a modular, replaceable visual skin layer.

## Current milestone
- Responsive 8×8 chessboard and legal chess play powered by chess.js.
- Check, checkmate, stalemate, draw detection, castling, en passant and promotion.
- Move history, undo, restart and board flip.
- **Skin Engine:** presentation-only layer; does not alter chess rules, pieces' logical identity, game state or move history.
- **Classic fallback** plus the first standalone pack, **Cyberpunk Neon**.
- Skin choice is saved locally in the browser; no account or paid storage required.

## Skin architecture
- `skin-engine.js`: applies a selected pack and restores Classic when a pack is unavailable.
- `skin-packs/cyberpunk/manifest.json`: pack identity and compatibility metadata.
- `skin-packs/cyberpunk/skin.css`: board/panel colors, neon accents and interaction states.
- `skin-packs/cyberpunk/pieces.svg`: 12 original vector piece symbols (six types × two sides).
- The Worker serves the skin engine and pack assets on separate routes. The pack source files stay isolated in their own folder; the deployed Worker currently embeds those files at deploy time. Replacing or removing a pack therefore requires updating the pack registration/asset routes and redeploying, but never requires rebuilding the chess rules or game-state layer.

## Routes
- `/` — chess game and skin selector.
- `/api/health` — service health.
- `/skin-engine.js` — isolated skin manager.
- `/skins/cyberpunk/skin.css` — Cyberpunk theme styles.
- `/skins/cyberpunk/pieces.svg` — Cyberpunk vector pieces.

## Add another skin
Create a folder under `skin-packs/<id>/` with a manifest, CSS and optional SVG sprite. Register its ID and stylesheet in `skin-engine.js`, add a Worker asset route, and add its option to the selector. The chess rules and game state do not need to change.

## Runtime dependency
Chess rules are provided by [chess.js](https://github.com/jhlywa/chess.js), BSD-2-Clause, loaded from esm.sh at runtime. The MA CHESS skin engine and Cyberpunk Neon art are original project assets under MIT. No paid APIs, storage or services are required for this milestone.
