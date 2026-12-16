# MA CINEMA ENGINE

Cloud-only cinematic rendering capability for MA Core. This first vertical slice uses Blender in headless mode on GitHub-hosted runners and publishes the rendered MP4 as a GitHub Actions artifact.

## Scope (v0.1)
- Procedural 3D scene generation (no downloaded scene assets).
- Headless Blender rendering on GitHub Actions.
- Runner package setup isolates Ubuntu apt sources from unrelated third-party feeds.
- The headless runner installs EGL/OpenGL runtime libraries required by Blender.
- H.264 MP4 encoding and validation with FFprobe.
- Artifact upload to GitHub Actions (7-day retention).
- No PC, self-hosted runner, paid API, cloud billing, or external credential required.

## Run
1. Open Actions → MA Cinema Render.
2. Choose Run workflow.
3. Select preview (default) or production, then start.
4. Download ma-cinema-mp4 from the completed run's Artifacts section.

Pushes and pull requests run a small smoke render. Manual runs produce a longer render.

## Parameters
- preview: 96 frames at 24 fps (4 seconds), 1280×720.
- production: 240 frames at 24 fps (10 seconds), 1280×720.

The initial scene is a procedural animated title shot intended to prove the complete 3D → MP4 pipeline, not a finished narrative film.

## Cloud storage boundary
GitHub Actions artifacts are temporary build outputs, not permanent archival storage. This workflow retains them for 7 days. A later storage adapter can publish to a durable destination; paid storage (including Cloudflare R2) is deliberately not enabled. Do not put credentials into repository files.

## Roadmap
- [x] Cloud 3D render and MP4 smoke pipeline
- [ ] Scripted scene/storyboard input contract
- [ ] Vietnamese narration and subtitle timeline
- [ ] Open-source text-to-speech adapter
- [ ] Audio/video mux and loudness checks
- [ ] Durable free cloud publication adapter
- [ ] MA Core task-ledger integration and status callbacks

## Security and cost
The workflow runs only on GitHub-hosted runners. It uses official GitHub Actions for checkout and artifact upload, installs Blender/FFmpeg from Ubuntu packages, and requires no secrets. GitHub Actions usage and artifact limits depend on account/repository policy; keep renders short and avoid enabling paid services.
