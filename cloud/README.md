# MA Cloud Workspace

A PC-independent cloud workspace foundation for MA Digital Lifeform / MA Core.

## Current scope

- Cloudflare Worker API with a browser dashboard served as static assets.
- Cloudflare D1 schema for durable tasks, memory records, and audit events.
- Bearer-token protection for all data-changing and data-reading API routes.
- Scheduled heartbeat to verify the cloud scheduler is alive.
- Manually triggered GitHub Actions deployment workflow; it deploys only when explicitly started and the required repository secrets are configured.

## Free-first deployment

This project is designed to be free-first, but the connected Cloudflare account's billing plan and current usage have not yet been independently verified. Do not assume deployment is cost-free until the account plan, usage and applicable limits are checked. Never upgrade a plan or enable paid products automatically. Review current limits before deployment:

- https://developers.cloudflare.com/workers/platform/limits/
- https://developers.cloudflare.com/d1/platform/limits/

No paid plan, paid API, server rental, or billing upgrade is required or authorized by this project. Configure account spending controls and do not enable paid features.

## Required one-time account setup

1. Verify the account is on a no-cost plan and set spending protections; do not upgrade.
2. Create a D1 database named `ma-cloud-db`.
3. Copy its database ID into `cloud/worker/wrangler.toml`.
4. Apply `cloud/worker/schema.sql` to that database using Wrangler.
5. Create a Cloudflare API token with only the permissions needed to deploy this Worker.
6. Add GitHub Actions repository secrets:
   - `CLOUDFLARE_API_TOKEN`
   - `CLOUDFLARE_ACCOUNT_ID`
   - `MA_ADMIN_TOKEN` (a long random secret)
7. Enable Actions and run the `Deploy MA Cloud Workspace` workflow.

The repository integration can write source code, but it cannot create or authorize a Cloudflare account on the user's behalf. No secret should be committed to Git. The workflow is manual-only; it does not run on pushes or pull requests.

## API

- `GET /api/health` — public health check.
- `GET /api/tasks` — list recent tasks (Bearer token required).
- `POST /api/tasks` — enqueue a task record (Bearer token required).
- `GET /api/memory` — list recent memory records (Bearer token required).
- `POST /api/memory` — save a memory record (Bearer token required).

This is a foundation, not yet an autonomous agent. It does not execute arbitrary tools, call an AI model, or claim to have independent reasoning. Those capabilities require separately reviewed adapters, authorization, quotas, and durable execution controls.

## Security

- Keep `MA_ADMIN_TOKEN` private.
- Use a unique high-entropy token.
- Never store provider/API credentials in D1 memory records.
- The dashboard keeps the token in page memory only; refreshing clears it.
- All queued tasks are data records only. No task is automatically executed in this initial release.
