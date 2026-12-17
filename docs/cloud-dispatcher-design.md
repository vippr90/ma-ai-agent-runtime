# MA Cloud Dispatcher — design proposal

Status: draft; not deployed.

## Goal

Connect the existing MA Core task runtime to Cloudflare D1 without making the Cloudflare Worker pretend it can execute local-only tools. The cloud layer persists, leases, routes, and records work. An executor performs only tools registered in its own trusted runtime.

## Current deployed boundary

The deployed `ma-cloud-workspace` Worker currently exposes health, task create/list, memory create/list, and a scheduled heartbeat. It does not execute tasks. D1 currently stores task title/description/status/timestamps, with statuses queued/running/blocked/completed/failed/cancelled.

## Proposed task contract

- `task_type`: stable registered executor operation name; never arbitrary code.
- `payload_json`: validated JSON input, bounded by an application-level size limit.
- `idempotency_key`: caller-provided stable key; unique when present.
- `attempt_count`, `max_attempts`: bounded retry accounting.
- `lease_owner`, `lease_expires_at`: time-limited claim, not permanent ownership.
- `result_json`, `error_json`, `started_at`, `completed_at`: outcome and lifecycle.

The additive SQL migration is in `migrations/0002_task_dispatcher.sql`. It must be tested on a disposable D1 database before applying to production. It is not idempotent and must be recorded/applied exactly once by a migration runner.

## State transitions

- queued -> running: atomic lease claim.
- running -> completed: owner-matched completion before lease expiry.
- running -> failed: owner-matched terminal failure or exhausted attempts.
- running -> queued: expired lease recovery when attempts remain.
- queued/running -> blocked: approval required; approval must bind task ID, step ID, tool name, and input digest.
- any non-terminal -> cancelled: authenticated cancellation, checked by executor before each step.

Terminal states: completed, failed, cancelled. A blocked task is not eligible for automatic execution.

## Atomic claim

Use a single conditional UPDATE with a subquery selecting the oldest eligible row and RETURNING the claimed row. The update must set owner, lease expiry, started_at, and increment attempt_count in the same statement. If no row is returned, there is no work. Never SELECT a queued task and then UPDATE it in separate calls.

Every heartbeat/renewal/completion/failure update must include both task ID and lease_owner. A worker whose lease has expired must not be able to commit a result.

## Idempotency

The unique partial index prevents duplicate task creation for a supplied idempotency key. The API should return the existing task for a repeated key only when the canonical request hash matches; otherwise return conflict. Executor side effects also need per-tool idempotency keys because a lease can expire after a side effect but before result persistence.

## Security and execution boundary

- Never accept arbitrary shell commands, URLs-to-fetch, module names, or executable source in payloads.
- Resolve `task_type` through an allowlisted registry.
- Validate payload schemas and size before enqueueing.
- Keep admin credentials in Worker secrets; compare bearer tokens using a constant-time Web Crypto helper.
- Do not place secrets, personal data, or D1 exports in the public repository.
- Approval must be authenticated outside the current boolean approval signal.
- Cloud executor and local executor advertise separate capabilities; local-only tools remain unavailable while the PC is offline.

## Rollout gates

1. Test migration against a disposable database containing a copy of representative schema and rows.
2. Add unit tests for duplicate enqueue, hash conflict, concurrent claims, lease expiry, stale-owner completion, max attempts, cancellation, blocked approval, and restart recovery.
3. Add API contract tests for enqueue/claim/renew/complete/fail.
4. Deploy to a staging Worker and staging D1 first.
5. Verify backup/restore and rollback procedure.
6. Only then schedule a production rollout.

## Cost and scope

Use the existing Worker + D1 resources only. Do not enable R2, Queues, paid Workers features, or any other billable service as part of this proposal. Review current plan limits before any scale-up.
