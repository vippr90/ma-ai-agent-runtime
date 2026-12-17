# Durable Workflow State Design

Status: schema proposal added in `migrations/0004_durable_workflow_state.sql`; not applied to production D1.

## Why

The current AgentRuntime keeps its in-flight plan and current step in a private in-memory Map. A Worker restart therefore loses continuation state. The task ledger currently persists task-level status and attempts, but not a normalized per-step execution record.

## Proposed storage

- `task_execution_state`: durable plan, current step, workflow status, context, optimistic state version, and lease.
- `task_steps`: one row per step with tool name, canonical input JSON and SHA-256, status, approval reference, result/error, attempt count and idempotency key.
- `task_approvals`: migration 0003's separate approval ledger; step rows may reference an approval record.

## Recovery and side-effect safety

- On restart, load the plan and step rows rather than reconstructing progress from a prompt.
- Completed steps are never replayed.
- A step left in `running` after its lease expires becomes `needs_reconciliation` unless its tool is explicitly declared idempotent and can safely be retried.
- A pending approval resumes only after the approval verifier atomically consumes a valid, unexpired decision for the exact task/step/tool/input digest.
- Use conditional updates on `state_version` and lease owner to prevent stale executors from overwriting newer state.
- Do not store credentials, raw approval tokens, or unbounded external response bodies in the plan/context/result fields.

## Validation performed

Using a disposable SQLite database with the live task-table column shape, migrations 0003 and 0004 were applied and re-run. Checks passed for:
- additive table creation and safe re-run;
- task and approval foreign keys;
- unique task/step identity;
- input digest length constraint.

This is a SQLite compatibility test, not a production D1 migration test. Migration 0004 has not been applied to the live database. It also does not yet implement the executor's persistence adapter or restart recovery loop.

## Next implementation gates

1. Implement a D1 repository adapter for task state and steps.
2. Persist the complete plan and all step inputs before execution begins.
3. Use conditional state-version updates and owner-matched leases.
4. Persist each tool result before advancing the current step.
5. Reconcile uncertain side effects without blind replay.
6. Add restart, concurrency, lease expiry, stale owner, and crash-after-side-effect tests.
7. Validate on a disposable D1 clone and staging Worker before production rollout.


## Durable cancellation

The D1 queue supports an explicit cancellation transition for queued and running tasks. Queue cancellation and nonterminal worker-profile cancellation are written in one D1 batch; the lease is cleared so the current runner's next heartbeat fails. The runner reads the durable task state after lease loss: a confirmed `cancelled` state is reported as cancellation rather than an ambiguous lease loss. The task cannot be finalized by the stale runner because completion still requires `status='running'` and the matching lease owner.

Cancellation does not overwrite worker profiles that already contain durable terminal results (`completed`, `needs_review`, or `rejected`). This preserves the existing restart-reconciliation path and prevents cancellation from erasing accepted work. The authenticated API route is `POST /api/workforce/tasks/{taskId}/cancel`; no migration is needed because the Workforce schema already includes the `cancelled` status.
