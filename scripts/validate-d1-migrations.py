#!/usr/bin/env python3
"""Validate additive MA Cloud D1 migrations against the observed production task schema.

Uses only Python's standard-library SQLite engine. This is a schema/constraint
smoke test, not a substitute for a disposable remote D1 concurrency test.
"""
from __future__ import annotations

import hashlib
import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = ROOT / "migrations"


def main() -> None:
    db = sqlite3.connect(":memory:")
    db.execute("PRAGMA foreign_keys = ON")
    db.executescript(
        """
        CREATE TABLE tasks (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'queued'
            CHECK (status IN ('queued','running','blocked','completed','failed','cancelled')),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          idempotency_key TEXT,
          payload_json TEXT NOT NULL DEFAULT '{}',
          result_json TEXT,
          attempt_count INTEGER NOT NULL DEFAULT 0,
          max_attempts INTEGER NOT NULL DEFAULT 5,
          lease_owner TEXT,
          lease_expires_at TEXT,
          next_attempt_at TEXT,
          last_error TEXT,
          started_at TEXT,
          completed_at TEXT
        );
        INSERT INTO tasks (id, title, status, created_at, updated_at)
        VALUES ('existing-queued-task', 'Existing queued task', 'queued', '2026-12-14', '2026-12-14');
        """
    )

    original_task = db.execute(
        "SELECT id, title, status, created_at, updated_at FROM tasks"
    ).fetchall()
    original_columns = [row[1] for row in db.execute("PRAGMA table_info(tasks)")]

    additive_migrations = ("0003_task_approvals.sql", "0004_durable_workflow_state.sql", "0005_agent_workforce.sql", "0006_skill_security.sql")
    for migration in (*additive_migrations, "0007_skill_security_revision.sql"):
        db.executescript((MIGRATIONS / migration).read_text(encoding="utf-8"))

    # The CREATE TABLE migrations are deliberately safe to re-run. SQLite's
    # ADD COLUMN migration is applied exactly once, as in a numbered D1 ledger.
    for migration in additive_migrations:
        db.executescript((MIGRATIONS / migration).read_text(encoding="utf-8"))
    security_columns = {row[1] for row in db.execute("PRAGMA table_info(skill_security_state)")}
    assert "revision" in security_columns, "Skill security revision migration was not applied"

    assert db.execute(
        "SELECT id, title, status, created_at, updated_at FROM tasks"
    ).fetchall() == original_task, "Existing task rows changed"
    assert [row[1] for row in db.execute("PRAGMA table_info(tasks)")] == original_columns, (
        "Additive workflow migrations unexpectedly changed the tasks table"
    )

    digest = hashlib.sha256(b"{}").hexdigest()
    token_hash = hashlib.sha256(b"test-only-token").hexdigest()
    db.execute(
        """INSERT INTO task_approvals
           (id, task_id, step_id, tool_name, input_sha256, approval_token_hash,
            requested_by, requested_at, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        ("approval-1", "existing-queued-task", "step-1", "safe.read",
         digest, token_hash, "test", "2026-12-14T00:00:00Z", "2026-12-14T01:00:00Z"),
    )
    db.execute(
        """INSERT INTO task_execution_state
           (task_id, status, plan_json, context_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)""",
        ("existing-queued-task", "awaiting_approval", '{"steps":1}', "{}",
         "2026-12-14T00:00:00Z", "2026-12-14T00:00:00Z"),
    )
    db.execute(
        """INSERT INTO task_steps
           (task_id, step_index, tool_name, input_json, input_sha256, status, approval_id)
           VALUES (?, ?, ?, ?, ?, ?, ?)""",
        ("existing-queued-task", 1, "safe.read", "{}", digest, "awaiting_approval", "approval-1"),
    )

    assert db.execute("PRAGMA foreign_key_check").fetchall() == [], "Foreign-key check failed"
    assert db.execute("SELECT COUNT(*) FROM task_steps").fetchone()[0] == 1
    assert db.execute(
        "SELECT status FROM task_execution_state WHERE task_id = ?",
        ("existing-queued-task",),
    ).fetchone()[0] == "awaiting_approval"

    db.execute(
        """INSERT INTO worker_profiles
           (worker_id, role, provider, model, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)""",
        ("research", "Research", "groq", "openai/gpt-oss-120b",
         "2026-12-17T00:00:00Z", "2026-12-17T00:00:00Z"),
    )
    db.execute(
        """INSERT INTO worker_memory
           (memory_id, worker_id, memory_type, content_json, created_at)
           VALUES (?, ?, ?, ?, ?)""",
        ("memory-1", "research", "task.completed", '{"taskId":"task-1"}',
         "2026-12-17T00:00:00Z"),
    )
    db.execute(
        """INSERT INTO worker_task_profiles
           (task_id, worker_id, status, task_json, result_json, error_json, started_at, completed_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        ("task-1", "research", "completed", '{"query":"test"}', '{"answer":42}', None,
         "2026-12-17T00:00:00Z", "2026-12-17T00:01:00Z",
         "2026-12-17T00:00:00Z", "2026-12-17T00:01:00Z"),
    )
    db.execute(
        """INSERT INTO workforce_queue
           (task_id, worker_id, task_json, result_json, status, lease_owner, lease_expires_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        ("queued-1", "research", '{"query":"test"}', '{"ok":true}', "running", "runner-1",
         "2026-12-17T00:01:00Z", "2026-12-17T00:00:00Z", "2026-12-17T00:00:00Z"),
    )
    assert db.execute("PRAGMA foreign_key_check").fetchall() == [], "Workforce foreign-key check failed"
    assert db.execute("SELECT COUNT(*) FROM worker_memory WHERE worker_id = 'research'").fetchone()[0] == 1
    assert db.execute("SELECT status FROM workforce_queue WHERE task_id = 'queued-1'").fetchone()[0] == "running"
    assert db.execute("SELECT result_json FROM workforce_queue WHERE task_id = 'queued-1'").fetchone()[0] == '{"ok":true}'
    assert db.execute("SELECT completed_at FROM worker_task_profiles WHERE task_id = 'task-1'").fetchone()[0] == "2026-12-17T00:01:00Z"

    # The queue task ID is global, while worker task profiles are worker-scoped.
    db.execute(
        """INSERT INTO worker_profiles (worker_id, role, created_at, updated_at)
           VALUES ('clerk', 'Clerk', '2026-12-17T00:00:00Z', '2026-12-17T00:00:00Z')"""
    )
    db.execute(
        """INSERT INTO worker_task_profiles
           (task_id, worker_id, status, task_json, created_at, updated_at)
           VALUES ('shared-task', 'research', 'running', '{}', '2026-12-17', '2026-12-17'),
                  ('shared-task', 'clerk', 'running', '{}', '2026-12-17', '2026-12-17')"""
    )
    db.execute(
        """INSERT INTO workforce_queue
           (task_id, worker_id, task_json, status, attempt_count, max_attempts,
            lease_owner, lease_expires_at, created_at, updated_at)
           VALUES ('shared-task', 'research', '{}', 'running', 1, 3, 'runner',
                   '2026-12-18T00:00:00Z', '2026-12-17', '2026-12-17')"""
    )

    # A second claimant cannot lease the same queued row after the first atomic UPDATE.
    db.execute(
        """INSERT INTO workforce_queue
           (task_id, worker_id, task_json, status, attempt_count, max_attempts, created_at, updated_at)
           VALUES ('claim-once', 'research', '{}', 'queued', 0, 3, '2026-12-17', '2026-12-17')"""
    )
    claim_sql = """UPDATE workforce_queue
        SET status='running', attempt_count=attempt_count+1, lease_owner='runner-a',
            lease_expires_at='2026-12-18T00:00:00Z', updated_at='2026-12-17T00:01:00Z'
        WHERE task_id=(SELECT task_id FROM workforce_queue WHERE status='queued'
                       ORDER BY priority DESC, created_at ASC LIMIT 1)
          AND status='queued' RETURNING task_id"""
    assert db.execute(claim_sql).fetchone()[0] == "claim-once"
    assert db.execute(claim_sql).fetchone() is None, "A queued task was claimed twice"

    # Commit the fixture first so the injected failure rolls back only the transaction under test.
    db.commit()

    # Completion and profile synchronization must commit or roll back together.
    try:
        with db:
            db.execute(
                """UPDATE workforce_queue SET status='completed', result_json='{"ok":true}',
                   lease_owner=NULL, lease_expires_at=NULL, updated_at='2026-12-17T00:02:00Z'
                   WHERE task_id='shared-task' AND status='running' AND lease_owner='runner'"""
            )
            db.execute("UPDATE missing_table SET status='completed'")
    except sqlite3.OperationalError:
        pass
    assert db.execute("SELECT status FROM workforce_queue WHERE task_id='shared-task'").fetchone()[0] == "running", (
        "Queue update was not rolled back when profile update failed"
    )

    with db:
        db.execute(
            """UPDATE workforce_queue SET status='completed', result_json='{"ok":true}',
               lease_owner=NULL, lease_expires_at=NULL, updated_at='2026-12-17T00:03:00Z'
               WHERE task_id='shared-task' AND status='running' AND lease_owner='runner'"""
        )
        db.execute(
            """UPDATE worker_task_profiles SET status='completed', result_json='{"ok":true}',
               updated_at='2026-12-17T00:03:00Z'
               WHERE task_id='shared-task'
                 AND worker_id=(SELECT worker_id FROM workforce_queue WHERE task_id='shared-task')
                 AND EXISTS (SELECT 1 FROM workforce_queue WHERE task_id='shared-task'
                             AND status='completed' AND updated_at='2026-12-17T00:03:00Z')"""
        )
    assert db.execute(
        "SELECT status FROM worker_task_profiles WHERE task_id='shared-task' AND worker_id='research'"
    ).fetchone()[0] == "completed"
    assert db.execute(
        "SELECT status FROM worker_task_profiles WHERE task_id='shared-task' AND worker_id='clerk'"
    ).fetchone()[0] == "running", "Queue synchronization crossed worker boundaries"

    # Expired leases return to queued for retry, or become terminal failures at the retry limit.
    for task_id, attempts, maximum in (("retry-expired", 1, 3), ("terminal-expired", 3, 3)):
        db.execute(
            """INSERT INTO worker_task_profiles
               (task_id, worker_id, status, task_json, created_at, updated_at)
               VALUES (?, 'research', 'running', '{}', '2026-12-17', '2026-12-17')""",
            (task_id,),
        )
        db.execute(
            """INSERT INTO workforce_queue
               (task_id, worker_id, task_json, status, attempt_count, max_attempts,
                lease_owner, lease_expires_at, created_at, updated_at)
               VALUES (?, 'research', '{}', 'running', ?, ?, 'old-runner',
                       '2026-12-17T00:00:00Z', '2026-12-17', '2026-12-17')""",
            (task_id, attempts, maximum),
        )
    with db:
        db.execute(
            """UPDATE workforce_queue
               SET status=CASE WHEN attempt_count < max_attempts THEN 'queued' ELSE 'failed' END,
                   lease_owner=NULL, lease_expires_at=NULL, updated_at='2026-12-17T00:04:00Z'
               WHERE status='running' AND lease_expires_at <= '2026-12-17T00:04:00Z'"""
        )
        db.execute(
            """UPDATE worker_task_profiles SET status=(
                   SELECT status FROM workforce_queue
                   WHERE workforce_queue.task_id=worker_task_profiles.task_id
                     AND workforce_queue.worker_id=worker_task_profiles.worker_id
               ), updated_at='2026-12-17T00:04:00Z'
               WHERE EXISTS (SELECT 1 FROM workforce_queue
                   WHERE workforce_queue.task_id=worker_task_profiles.task_id
                     AND workforce_queue.worker_id=worker_task_profiles.worker_id
                     AND status IN ('queued','failed')
                     AND updated_at='2026-12-17T00:04:00Z' AND lease_owner IS NULL)"""
        )
    assert db.execute("SELECT status FROM worker_task_profiles WHERE task_id='retry-expired'").fetchone()[0] == "queued"
    assert db.execute("SELECT status FROM worker_task_profiles WHERE task_id='terminal-expired'").fetchone()[0] == "failed"


    # Process restart matrix: outage before claim leaves work queued; a crash
    # after claim is recovered after lease expiry and can be claimed by a new owner.
    db.execute(
        """INSERT INTO worker_task_profiles
           (task_id, worker_id, status, task_json, created_at, updated_at)
           VALUES ('restart-before-work', 'research', 'queued', '{}', '2026-12-17', '2026-12-17')"""
    )
    db.execute(
        """INSERT INTO workforce_queue
           (task_id, worker_id, task_json, status, attempt_count, max_attempts, created_at, updated_at)
           VALUES ('restart-before-work', 'research', '{}', 'queued', 0, 3, '2026-12-17', '2026-12-17')"""
    )
    # A lost connection before a successful claim has no durable side effect.
    assert db.execute("SELECT status FROM workforce_queue WHERE task_id='restart-before-work'").fetchone()[0] == "queued"
    db.execute(
        """UPDATE workforce_queue SET status='running', attempt_count=attempt_count+1,
           lease_owner='crashed-runner', lease_expires_at='2026-12-17T00:05:00Z'
           WHERE task_id='restart-before-work' AND status='queued'"""
    )
    db.execute("UPDATE worker_task_profiles SET status='running' WHERE task_id='restart-before-work'")
    # Expired lease: recovery releases the stale owner and requeues within retry budget.
    db.execute(
        """UPDATE workforce_queue SET status=CASE
             WHEN EXISTS (SELECT 1 FROM worker_task_profiles p
               WHERE p.task_id=workforce_queue.task_id AND p.worker_id=workforce_queue.worker_id
                 AND p.status IN ('completed','needs_review','rejected')) THEN 'queued'
             WHEN attempt_count < max_attempts THEN 'queued' ELSE 'failed' END,
           lease_owner=NULL, lease_expires_at=NULL, updated_at='2026-12-17T00:06:00Z'
           WHERE task_id='restart-before-work' AND status='running'
             AND lease_expires_at <= '2026-12-17T00:06:00Z'"""
    )
    db.execute(
        """UPDATE worker_task_profiles SET status=CASE
             WHEN status IN ('completed','needs_review','rejected') THEN status
             ELSE (SELECT status FROM workforce_queue WHERE task_id=worker_task_profiles.task_id
                   AND worker_id=worker_task_profiles.worker_id) END,
           updated_at='2026-12-17T00:06:00Z'
           WHERE task_id='restart-before-work'"""
    )
    assert db.execute("SELECT status FROM workforce_queue WHERE task_id='restart-before-work'").fetchone()[0] == "queued"
    # A new runner owns the next lease; the stale process cannot commit.
    db.execute(
        """UPDATE workforce_queue SET status='running', attempt_count=attempt_count+1,
           lease_owner='restarted-runner', lease_expires_at='2026-12-17T00:10:00Z'
           WHERE task_id='restart-before-work' AND status='queued'"""
    )
    stale = db.execute(
        """UPDATE workforce_queue SET status='completed'
           WHERE task_id='restart-before-work' AND status='running'
             AND lease_owner='crashed-runner'"""
    )
    assert stale.rowcount == 0, "A stale process must not finalize a reclaimed task"
    assert db.execute("SELECT lease_owner FROM workforce_queue WHERE task_id='restart-before-work'").fetchone()[0] == "restarted-runner"

    # Crash after durable worker completion but before queue finalization:
    # keep the accepted result terminal and requeue only for reconciliation,
    # even if the ordinary retry budget has already been exhausted.
    db.execute(
        """INSERT INTO worker_task_profiles
           (task_id, worker_id, status, task_json, result_json, created_at, updated_at)
           VALUES ('saved-before-crash', 'research', 'completed', '{}', '{"answer":42}', '2026-12-17', '2026-12-17')"""
    )
    db.execute(
        """INSERT INTO workforce_queue
           (task_id, worker_id, task_json, status, attempt_count, max_attempts, lease_owner,
            lease_expires_at, created_at, updated_at)
           VALUES ('saved-before-crash', 'research', '{}', 'running', 3, 3, 'dead-runner',
                   '2026-12-17T00:05:00Z', '2026-12-17', '2026-12-17')"""
    )
    db.execute(
        """UPDATE workforce_queue SET status=CASE
             WHEN EXISTS (SELECT 1 FROM worker_task_profiles p
               WHERE p.task_id=workforce_queue.task_id AND p.worker_id=workforce_queue.worker_id
                 AND p.status IN ('completed','needs_review','rejected')) THEN 'queued'
             WHEN attempt_count < max_attempts THEN 'queued' ELSE 'failed' END,
           lease_owner=NULL, lease_expires_at=NULL, updated_at='2026-12-17T00:07:00Z'
           WHERE task_id='saved-before-crash' AND status='running'
             AND lease_expires_at <= '2026-12-17T00:07:00Z'"""
    )
    assert db.execute("SELECT status FROM workforce_queue WHERE task_id='saved-before-crash'").fetchone()[0] == "queued"
    assert db.execute("SELECT status FROM worker_task_profiles WHERE task_id='saved-before-crash'").fetchone()[0] == "completed"
    assert db.execute("SELECT result_json FROM worker_task_profiles WHERE task_id='saved-before-crash'").fetchone()[0] == '{"answer":42}'

    # Repeated crashes with no saved result consume only the bounded attempt budget.
    db.execute(
        """INSERT INTO worker_task_profiles
           (task_id, worker_id, status, task_json, created_at, updated_at)
           VALUES ('restart-exhausted', 'research', 'running', '{}', '2026-12-17', '2026-12-17')"""
    )
    db.execute(
        """INSERT INTO workforce_queue
           (task_id, worker_id, task_json, status, attempt_count, max_attempts, lease_owner,
            lease_expires_at, created_at, updated_at)
           VALUES ('restart-exhausted', 'research', '{}', 'running', 3, 3, 'dead-runner',
                   '2026-12-17T00:05:00Z', '2026-12-17', '2026-12-17')"""
    )
    db.execute(
        """UPDATE workforce_queue SET status=CASE
             WHEN EXISTS (SELECT 1 FROM worker_task_profiles p
               WHERE p.task_id=workforce_queue.task_id AND p.worker_id=workforce_queue.worker_id
                 AND p.status IN ('completed','needs_review','rejected')) THEN 'queued'
             WHEN attempt_count < max_attempts THEN 'queued' ELSE 'failed' END,
           lease_owner=NULL, lease_expires_at=NULL, updated_at='2026-12-17T00:08:00Z'
           WHERE task_id='restart-exhausted' AND status='running'
             AND lease_expires_at <= '2026-12-17T00:08:00Z'"""
    )
    db.execute(
        """UPDATE worker_task_profiles SET status=(
             SELECT status FROM workforce_queue WHERE task_id=worker_task_profiles.task_id
               AND worker_id=worker_task_profiles.worker_id)
           WHERE task_id='restart-exhausted'"""
    )
    assert db.execute("SELECT status FROM workforce_queue WHERE task_id='restart-exhausted'").fetchone()[0] == "failed"
    assert db.execute("SELECT status FROM worker_task_profiles WHERE task_id='restart-exhausted'").fetchone()[0] == "failed"

    # Durable Skill revocation/quarantine state survives Worker restarts.
    db.execute(
        """INSERT INTO skill_security_state
           (skill_id, status, reason, updated_at, quarantined_at)
           VALUES ('ma.suspicious', 'quarantined', 'Repeated policy violations',
                   '2026-12-18T00:00:00Z', '2026-12-18T00:00:00Z')"""
    )
    db.execute(
        """INSERT INTO skill_security_events
           (event_id, skill_id, worker_id, severity, reason, created_at)
           VALUES ('event-1', 'ma.suspicious', 'research', 'critical',
                   'digest mismatch', '2026-12-18T00:00:00Z')"""
    )
    assert db.execute(
        "SELECT status FROM skill_security_state WHERE skill_id='ma.suspicious'"
    ).fetchone()[0] == "quarantined"
    assert db.execute(
        "SELECT COUNT(*) FROM skill_security_events WHERE skill_id='ma.suspicious' AND severity='critical'"
    ).fetchone()[0] == 1
    # Mirror the D1 store's atomic upserts: each security transition advances
    # a monotonic generation, and a stale restoration cannot clear a newer revoke.
    db.execute(
        """INSERT INTO skill_security_state
           (skill_id, status, reason, updated_at, quarantined_at, revision)
           VALUES ('ma.suspicious', 'quarantined', 'repeat quarantine', '2026-12-18T00:01:00Z',
                   '2026-12-18T00:01:00Z', 1)
           ON CONFLICT(skill_id) DO UPDATE SET
             status=CASE WHEN skill_security_state.status='revoked' THEN 'revoked' ELSE 'quarantined' END,
             reason=CASE WHEN skill_security_state.status='revoked' THEN skill_security_state.reason ELSE excluded.reason END,
             updated_at=excluded.updated_at,
             quarantined_at=COALESCE(skill_security_state.quarantined_at, excluded.quarantined_at),
             revision=skill_security_state.revision+1"""
    )
    assert db.execute(
        "SELECT revision FROM skill_security_state WHERE skill_id='ma.suspicious'"
    ).fetchone()[0] == 1
    # A second Worker reporting the same incident advances the shared row
    # without creating a second state record or clearing the deny status.
    db.execute(
        """INSERT INTO skill_security_state
           (skill_id, status, reason, updated_at, quarantined_at, revision)
           VALUES ('ma.suspicious', 'quarantined', 'duplicate Worker alert', '2026-12-18T00:01:30Z',
                   '2026-12-18T00:01:30Z', 1)
           ON CONFLICT(skill_id) DO UPDATE SET
             status=CASE WHEN skill_security_state.status='revoked' THEN 'revoked' ELSE 'quarantined' END,
             reason=CASE WHEN skill_security_state.status='revoked' THEN skill_security_state.reason ELSE excluded.reason END,
             updated_at=excluded.updated_at,
             quarantined_at=COALESCE(skill_security_state.quarantined_at, excluded.quarantined_at),
             revision=skill_security_state.revision+1"""
    )
    assert db.execute(
        "SELECT status, revision FROM skill_security_state WHERE skill_id='ma.suspicious'"
    ).fetchone() == ("quarantined", 2)
    db.execute(
        """INSERT INTO skill_security_state
           (skill_id, status, reason, updated_at, quarantined_at, revision)
           VALUES ('ma.suspicious', 'revoked', 'Administrator revocation', '2026-12-18T00:02:00Z',
                   '2026-12-18T00:02:00Z', 1)
           ON CONFLICT(skill_id) DO UPDATE SET
             status='revoked', reason=excluded.reason, updated_at=excluded.updated_at,
             quarantined_at=excluded.quarantined_at,
             revision=skill_security_state.revision+1"""
    )
    assert db.execute(
        "SELECT status, revision FROM skill_security_state WHERE skill_id='ma.suspicious'"
    ).fetchone() == ("revoked", 3)
    stale_restore = db.execute(
        """UPDATE skill_security_state SET status='active', reason='reviewed', updated_at='2026-12-18T00:03:00Z',
             quarantined_at=NULL, revision=revision+1
           WHERE skill_id='ma.suspicious' AND revision=2 AND status IN ('quarantined', 'revoked')"""
    )
    assert stale_restore.rowcount == 0, "A stale review must not clear a newer revoke"
    valid_restore = db.execute(
        """UPDATE skill_security_state SET status='active', reason='reviewed', updated_at='2026-12-18T00:04:00Z',
             quarantined_at=NULL, revision=revision+1
           WHERE skill_id='ma.suspicious' AND revision=3 AND status IN ('quarantined', 'revoked')"""
    )
    assert valid_restore.rowcount == 1, "A current reviewed restoration should succeed"
    assert db.execute(
        "SELECT status, revision FROM skill_security_state WHERE skill_id='ma.suspicious'"
    ).fetchone() == ("active", 4)
    assert db.execute("PRAGMA foreign_key_check").fetchall() == [], "Security migration foreign-key check failed"

    db.close()
    print("PASS: migrations 0003-0007 satisfy schema, restart, and concurrent security-transition checks")


if __name__ == "__main__":
    main()
