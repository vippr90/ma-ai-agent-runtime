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

    for migration in ("0003_task_approvals.sql", "0004_durable_workflow_state.sql", "0005_agent_workforce.sql"):
        db.executescript((MIGRATIONS / migration).read_text(encoding="utf-8"))

    # Both migrations are deliberately safe to re-run.
    for migration in ("0003_task_approvals.sql", "0004_durable_workflow_state.sql", "0005_agent_workforce.sql"):
        db.executescript((MIGRATIONS / migration).read_text(encoding="utf-8"))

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

    db.close()
    print("PASS: migrations 0003/0004/0005 are additive, re-runnable, and satisfy SQLite constraints")


if __name__ == "__main__":
    main()
