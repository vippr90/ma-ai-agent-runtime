# MA CINEMA ENGINE delivery plan

## Stage 1 — Cloud render proof
- Blender headless scene generation on GitHub-hosted runners.
- MP4 encode and FFprobe validation.
- Short-lived GitHub Actions artifact delivery.

## Stage 2 — Narration
- Define a narration manifest (Vietnamese text, voice, pace, scene timing).
- Add a pluggable open-source TTS backend after license and runner-cost review.
- Cache generated voice files only within the workflow run unless a durable storage destination is approved.

## Stage 3 — Film assembly
- Mix narration and licensed/original background audio with FFmpeg.
- Generate subtitles from the same timing manifest.
- Validate audio/video duration, codec, dimensions, and subtitle track.

## Stage 4 — MA Core integration
- Represent each render as an idempotent MA task with explicit state transitions.
- Persist job metadata and output references in the existing MA task ledger.
- Keep the renderer isolated from privileged MA Core credentials.
- Add status callbacks only after the workflow contract is stable.

## Storage decision
GitHub Actions artifacts are suitable for short-lived handoff, not long-term storage. Cloudflare R2 is excluded because it is not enabled and may incur charges. Durable publication must use a verified free allowance and remain opt-in; no paid plan or billing activation.
