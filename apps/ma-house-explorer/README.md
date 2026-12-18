# MA House Explorer

Cloud-first architectural 3D exploration workspace.

## Current deployment

- Cloudflare Worker: `ma-house-explorer`
- Public URL: https://ma-house-explorer.vippr90.workers.dev/
- Health endpoint: `/health`
- API: `GET /api/projects`, `POST /api/projects`
- Database: Cloudflare D1 database `ma-house-explorer-db` (APAC)
- Rendering: Babylon.js loaded in the browser from the official CDN.

## Current capabilities

- First-person 3D demonstration house, using meters as the scene unit.
- Keyboard/mouse controls for desktop and touch joystick/look controls for mobile.
- Create and list project records stored durably in D1.
- Project metadata schema includes an asset registry table for future storage integration.

## Important limitations

- The demo house is illustrative, not generated from a supplied floor plan.
- Floorplan file upload and persistent model/texture storage are not enabled yet because the account's R2 service requires activation in the Cloudflare dashboard.
- Browser rendering uses the user's device GPU. Remote GPU rendering / Unreal Pixel Streaming is not deployed.
- No claim of photorealistic or construction-accurate output until floorplan parsing, dimension calibration, geometry validation, and device testing are complete.

## Database

See `schema.sql`. The Worker uses the D1 binding `DB`.

## Next milestones

1. Enable an approved object-storage target (R2 after user activation, or another already-authorized free cloud store).
2. Add authenticated floorplan upload and asset versioning.
3. Implement calibrated 2D plan ingestion and editable wall/opening geometry.
4. Export validated GLB and load it in the Explorer.
5. Add room-level collision/navigation tests and Android performance profiles.
6. Evaluate remote GPU streaming only if a free, sustainable option is available; paid GPU must require explicit approval.
