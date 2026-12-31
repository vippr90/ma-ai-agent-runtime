# MA CHESS 3D Demo

Live demo: https://ma-chess-3d-demo.vippr90.workers.dev/

A separate Cloudflare Worker prototype for the MA CHESS 3D world concept. It does not replace the existing 2D Worker.

## Included
- Three.js scene with a 3D chessboard and modeled chess pieces.
- Orbit camera with bounded polar angle and zoom distance; pan is enabled.
- Three theme environments: Cyberpunk Neon, Fantasy Kingdom, Royal Palace.
- chess.js legal move handling, promotion to queen, undo and reset.
- Responsive HUD for desktop and touch screens.

## Runtime dependencies
Three.js and OrbitControls are loaded from jsDelivr; chess.js is loaded from esm.sh. An internet connection is required for these modules.

## Notes
This is an early visual prototype. Piece models and environments are procedural placeholders, not final production assets. Browser end-to-end rendering has not been independently verified in this session.
