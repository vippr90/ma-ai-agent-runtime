const DEFAULT_BATCH_LIMIT = 25;
const TERMINAL_TASK_STATES = ["completed", "failed", "blocked", "cancelled"];

function changedRows(result) {
  const count = Number(result?.meta?.changes ?? 0);
  return Number.isFinite(count) && count > 0 ? count : 0;
}

/**
 * Repairs only states that cannot belong to a live execution:
 * - running steps whose parent task is already terminal;
 * - lease metadata left on tasks that are not running.
 *
 * It never retries provider calls, replays tools, changes agent permissions,
 * or modifies task results. D1 batch keeps the two repairs atomic.
 */
export async function runSelfHealing(env, { limit = DEFAULT_BATCH_LIMIT } = {}) {
  if (!env?.DB?.prepare || typeof env.DB.batch !== "function") {
    return { status: "unavailable", repaired: { orphanedRunningSteps: 0, staleLeaseMetadata: 0 }, errors: ["D1_BATCH_UNAVAILABLE"] };
  }

  const boundedLimit = Math.max(1, Math.min(100, Math.trunc(Number(limit) || DEFAULT_BATCH_LIMIT)));
  const timestamp = new Date().toISOString();
  const terminal = TERMINAL_TASK_STATES.map(value => "'" + value + "'").join(", ");

  try {
    const statements = [
      env.DB.prepare(
        "UPDATE task_steps SET status = 'failed', error_code = 'WORKER_INTERRUPTED', updated_at = ? " +
        "WHERE id IN (SELECT s.id FROM task_steps s JOIN tasks t ON t.id = s.task_id " +
        "WHERE s.status = 'running' AND t.status IN (" + terminal + ") ORDER BY s.updated_at ASC LIMIT ?)"
      ).bind(timestamp, boundedLimit),
      env.DB.prepare(
        "UPDATE tasks SET lease_until = NULL, lease_token = NULL, updated_at = ? " +
        "WHERE id IN (SELECT id FROM tasks WHERE status IN ('queued','blocked','completed','failed','cancelled') " +
        "AND (lease_until IS NOT NULL OR lease_token IS NOT NULL) ORDER BY updated_at ASC LIMIT ?)"
      ).bind(timestamp, boundedLimit)
    ];
    const results = await env.DB.batch(statements);
    const orphanedRunningSteps = changedRows(results?.[0]);
    const staleLeaseMetadata = changedRows(results?.[1]);
    return {
      status: orphanedRunningSteps || staleLeaseMetadata ? "repaired" : "clean",
      checkedAt: timestamp,
      repaired: { orphanedRunningSteps, staleLeaseMetadata },
      batchLimit: boundedLimit,
      policy: "safe-state-reconciliation-only"
    };
  } catch {
    return {
      status: "degraded",
      checkedAt: timestamp,
      repaired: { orphanedRunningSteps: 0, staleLeaseMetadata: 0 },
      errors: ["SELF_HEALING_QUERY_FAILED"]
    };
  }
}
