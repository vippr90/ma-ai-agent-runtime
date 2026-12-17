# Production D1 Schema Reconciliation

Audit date: 2026-12-14  
Database: `ma-cloud-db`  
Status: read-only audit; no production schema changes made.

## Finding

The draft `migrations/0002_task_dispatcher.sql` is **not safe to apply to the currently deployed D1 database**.

The live `tasks` table already contains these dispatcher columns:

- `idempotency_key`
- `payload_json`
- `result_json`
- `attempt_count`
- `max_attempts`
- `lease_owner`
- `lease_expires_at`
- `next_attempt_at`
- `last_error`
- `started_at`
- `completed_at`

The draft migration attempts to add several of those columns again. A disposable SQLite compatibility test against the live column shape stops with:

```
duplicate column name: payload_json
```

Because the migration is a sequence of ALTER statements and is not transactional/idempotent, do not run it against production. A partial application could leave an ambiguous schema.

## Current execution contract

The deployed `ma-task-ledger` Worker reads the task type from `payload_json.type` (with a narrow legacy title fallback for `health_check`). It uses `last_error` for failure details and the existing lease/attempt fields. Do not add a second `task_type` source of truth without a deliberate compatibility migration.

The current task status values include `queued`, `running`, `blocked`, `completed`, `failed`, and `cancelled`.

## Required correction before rollout

1. Treat the live D1 schema as the compatibility baseline, not the original minimal table definition.
2. Reconcile migration history with the actual database before producing a numbered migration.
3. Prefer a migration runner that reads `PRAGMA table_info(tasks)` and applies only missing additive columns; record each applied migration in a migration ledger.
4. Test both paths: a fresh database built from the documented baseline, and a clone of the live schema with representative rows.
5. Keep approval state in a separate table keyed to task ID, step ID, tool name, and a canonical input digest. Never treat a client-supplied boolean as authenticated approval.
6. Do not apply any production migration until backup, rollback, and staging checks pass.

## Verified deployed progress

- The cloud task engine has completed a scheduled `health_check` attempt successfully.
- The GitHub search smoke task remains queued until a subsequent scheduled execution.
- The task engine and GitHub research Worker use existing Cloudflare Workers + D1 resources.
- No paid service was enabled and no production schema mutation was performed during this audit.

## Approval-ledger proposal added after this audit

A separate additive proposal, `migrations/0003_task_approvals.sql`, now defines a `task_approvals` table. It binds each pending decision to a task, step, tool name, SHA-256 digest of the canonical input, and a hash of a one-time approval nonce. It stores decision status and expiry, not the raw nonce.

The migration was tested against a disposable SQLite database using the live `tasks` column shape. The test passed for:
- table creation and safe re-run;
- insertion of a pending approval;
- foreign-key enforcement for task IDs;
- uniqueness of a task/step approval;
- status and digest-length constraints.

This is a schema proposal only. It has **not** been applied to production D1, and it does not by itself implement authenticated approval endpoints or executor-side verification. Those require separate code and API contract tests.


## Skill security transition concurrency

Migration `0007_skill_security_revision.sql` adds a monotonic `revision` to each Skill security-state row. Quarantine and revocation increment the revision in the same atomic upsert that writes the deny state. Reviewed restoration reads the current blocked state before integrity review, then performs a conditional update requiring the same revision and a blocked status. If any concurrent quarantine or revocation changed the row, the conditional update affects zero rows and restoration fails closed. This protects the critical restore-versus-revoke race across separate Worker isolates.

The SQLite migration validator now applies migration 0007 once, re-runs the idempotent table-creation migrations separately, and exercises stale/current compare-and-swap restoration. This remains a local schema/concurrency simulation; no live D1 migration or multi-isolate production test has been run.
