# MA Cloud Dispatcher — deployment gates

## Current production observations (2026-12-14)

- The active D1 database is `ma-cloud-db`.
- Its existing `tasks` table already contains the task payload, result, attempt, lease, retry-time and error columns used by the deployed `ma-task-ledger` Worker.
- The live `tasks` schema differs from the proposed `0002_task_dispatcher.sql` migration: the live schema has `last_error` and `next_attempt_at`, while that migration proposes `error_json` and does not add `last_error` or `next_attempt_at`.
- **Do not apply migration 0002 to the production database.** It is not a safe description of the live schema and is retained as historical design material until reconciled.
- Migrations `0003_task_approvals.sql` and `0004_durable_workflow_state.sql` have not been applied to production.

## Validation

Run:

```sh
python scripts/validate-d1-migrations.py
```

The test uses Python's standard-library SQLite engine and a fixture matching the observed live `tasks` schema. It checks that migrations 0003/0004 are additive and re-runnable, preserve an existing queued task, and enforce foreign keys, status checks, and workflow relationships.

This local SQLite check does **not** prove remote D1 transaction ordering, concurrent claim behavior, `RETURNING` semantics, or backup/restore. Those remain mandatory staging gates.

## Production rollout gates

1. Take and verify a private D1 backup.
2. Reconcile the full live schema against the repository migrations; never replay 0002 blindly.
3. Apply 0003 then 0004 only to a disposable D1 database first.
4. Test concurrent claims, lease expiry, worker restart, approval replay rejection, and uncertain side-effect reconciliation.
5. Verify restore from the backup.
6. Deploy the persistence adapter only after all staging tests pass.

No paid Cloudflare service is required or authorized by this plan.
