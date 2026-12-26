# MA Core Self-Diagnostics

The Cloud Worker exposes an administrator-only, read-only system health report:

`GET /api/system/diagnostics`

Authenticate with the existing `MA_ADMIN_TOKEN` bearer token. The endpoint does not accept agent credentials.

## Checks

- D1 binding and SQLite table catalog availability.
- Presence of required core tables and optional subsystem tables.
- Row counts for known MA tables.
- Task counts by lifecycle status.
- Expired leases on tasks still marked `running`.
- Suspended-agent count.
- Query failures, returned as bounded error codes without SQL or secret disclosure.

## Status semantics

- `healthy`: required tables and diagnostic queries are available; no warnings were detected.
- `warning`: the core checks are available, but operational attention may be useful (for example stale task leases, failed tasks, suspended agents, or missing optional tables).
- `degraded`: a required table or a critical diagnostic query is unavailable.

## Safety boundary

This first milestone is deliberately read-only. It does not retry tasks, modify agent status, alter policies, delete data, or change Cloudflare resources. Stale task leases are surfaced for review; the existing task executor already supports reclaiming expired leases through its lease-claim condition. Automated remediation will require separate idempotency and rollback safeguards.

The report is operational telemetry, not proof that every provider or external integration is functioning. No provider secrets, memory contents, or credential material are returned.
