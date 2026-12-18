# Cloud-first operating plan

## Verified infrastructure observed on 2026-12-18

- Cloudflare account has a Worker named `ma-cloud-workspace`.
- It is bound to D1 database `ma-cloud-db` (APAC region).
- The Worker has an `ASSETS` binding and a secret named `MA_ADMIN_TOKEN`.
- Its scheduled heartbeat is configured every 15 minutes.
- Separate Workers `ma-github-research` and `ma-task-ledger` are configured with schedules every 6 hours and every 5 minutes respectively.
- The task ledger has been recording heartbeats. This is evidence of scheduled execution, not proof that every task type or AI provider is operational.
- The Cloudflare account plan/billing status has not been verified. No plan upgrade or paid product is authorized.

## Target architecture

1. Cloudflare Workers: stateless API and orchestration entry points.
2. D1: durable task metadata, memory index, provider registry metadata, and audit events. Never put API keys or sensitive credentials in D1.
3. Cloudflare Queues or Workflows: durable asynchronous task execution, retries, and bounded orchestration after plan limits are checked.
4. Worker secrets: provider credentials, admin credentials, and signing keys.
5. R2: object/file storage only if needed and only after confirming no-cost quotas and retention requirements.
6. GitHub Actions: manual-only deployment pipeline; no deploy on ordinary commits.
7. GitHub: source-of-truth, tests, change review, and reproducible deployment config.

## Current blockers to genuine 100% cloud autonomy

- The current deployed workspace Worker is a task/memory API and heartbeat service, not yet the MA-MIN multi-provider runtime.
- The MA-MIN adapters are in the repository but no live provider credentials are configured.
- Public Worker endpoints could not be probed from the Cloudflare API execution environment; only configuration and stored telemetry were inspected.
- No live end-to-end AI inference has been demonstrated.
- Cloudflare billing plan and actual usage must be checked before enabling any feature that may incur charges.

## Security gates before live provider calls

- Use per-provider secrets; never accept arbitrary endpoint URLs from a task payload.
- Allowlist provider hosts and provider types.
- Require authenticated access for provider listing and inference.
- Enforce request size, token, timeout, concurrency, and daily budgets.
- Redact credentials and prompts from logs; store only minimal audit metadata.
- Keep task execution allowlisted. Never execute arbitrary shell, code, or user-supplied URLs.
- Require explicit approval for destructive actions, external side effects, or any paid API/provider.

## Completion criteria

Cloud-first is not considered complete until (a) the dashboard/API is reachable from an independent device, (b) D1 persistence is verified end-to-end, (c) a scheduled job runs while the user's PC is offline, (d) at least one no-cost or explicitly approved AI provider completes a real request, (e) retries and failure isolation pass tests, and (f) no PC/phone process is required for normal operation.
