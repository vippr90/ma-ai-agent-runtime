# Cloud Task API contract

This document describes the staged workspace Worker implementation at
`workers/ma-cloud-workspace/index.js`. It is not a claim that the production
Worker has been updated.

## Authentication

All task and memory routes require the existing `Authorization: Bearer ...`
admin token. The public `GET /api/health` endpoint remains unauthenticated.
The Worker compares bearer tokens without an early-exit string comparison.
Keep the token in a Worker secret; never put it in source or client-side code.

## Create a task

`POST /api/tasks` accepts a JSON object and requires an explicit task type.
Only the executor's currently supported allowlist is accepted:

- `health_check`: requires `title`; no query is accepted.
- `github_search`: requires `title` and a `query` of at least three characters.

The API constructs `payload_json` itself, always including `payload.type`.
Callers cannot submit arbitrary executor types or arbitrary payload properties.
The request body is bounded to 16 KiB while streaming.

Example:

```json
{
  "type": "github_search",
  "title": "Research Cloudflare Agents",
  "description": "Find maintained open-source agent frameworks",
  "query": "cloudflare agents sdk"
}
```

## Idempotency

Clients may send `Idempotency-Key` or `idempotency_key` (8-128 safe
characters). The key is persisted in the existing `tasks.idempotency_key`
column, protected by the existing partial unique index. A repeated request
returns the existing task instead of creating another one, including the
concurrent-insert race path.

## Validation

The task API tests cover explicit type allowlisting, both supported payload
shapes, malformed requests, idempotency key handling, and bearer-token
verification. CI runs the Node test suite on the configured Node versions.

## Current production boundary

The currently deployed `ma-cloud-workspace` Worker still has its earlier
implementation until a separate deployment is approved and performed. The
production Task Ledger currently claims one queued task per 15-minute cron
tick. This API patch does not alter the Task Ledger schedule or executor.

Before rollout:
1. Confirm the configured admin token remains valid and is stored as a Worker secret.
2. Run an isolated D1 integration test against the existing schema and unique index.
3. Verify the Worker binding names and static assets configuration.
4. Deploy to a staging Worker and test both supported task types end-to-end.
5. Only then plan a production rollout with a rollback version.

No production Worker or D1 schema was changed by this staged implementation.
