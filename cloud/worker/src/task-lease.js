function changedRows(result) {
  const value = Number(result?.meta?.changes ?? 0);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Atomically claims a queued step only while its parent task lease is current.
 * A worker that lost or outlived its lease must not start a provider request.
 */
export async function claimTaskStep(env, {
  taskId, stepId, leaseToken, timestamp = new Date().toISOString()
} = {}) {
  if (!env?.DB?.prepare || !taskId || !stepId || !leaseToken) {
    throw new TypeError("D1, taskId, stepId and leaseToken are required");
  }
  const result = await env.DB.prepare(
    "UPDATE task_steps SET status = 'running', attempts = attempts + 1, updated_at = ? " +
    "WHERE id = ? AND task_id = ? AND status = 'queued' " +
    "AND EXISTS (SELECT 1 FROM tasks WHERE id = ? AND lease_token = ? " +
    "AND status = 'running' AND lease_until > ?)"
  ).bind(timestamp, stepId, taskId, taskId, leaseToken, timestamp).run();
  return changedRows(result) === 1;
}

/**
 * Reserve quota only if the same live lease still owns the claimed step.
 * The conditional INSERT prevents stale workers from consuming quota.
 */
export async function reserveAgentQuota(env, {
  taskId, stepId, leaseToken, agentId, usageDate, dailyLimit,
  timestamp = new Date().toISOString()
} = {}) {
  if (!env?.DB?.prepare || !taskId || !stepId || !leaseToken || !agentId ||
      !usageDate || !Number.isFinite(Number(dailyLimit)) || Number(dailyLimit) < 1) {
    throw new TypeError("D1, task/step/lease/agent identifiers and a valid dailyLimit are required");
  }
  return env.DB.prepare(
    "INSERT INTO agent_usage (agent_id, usage_date, request_count) " +
    "SELECT ?, ?, 1 WHERE EXISTS (" +
    "SELECT 1 FROM tasks t JOIN task_steps s ON s.task_id = t.id " +
    "WHERE t.id = ? AND t.lease_token = ? AND t.status = 'running' " +
    "AND t.lease_until > ? AND s.id = ? AND s.status = 'running') " +
    "ON CONFLICT(agent_id, usage_date) DO UPDATE SET request_count = request_count + 1 " +
    "WHERE request_count < ? RETURNING request_count"
  ).bind(agentId, usageDate, taskId, leaseToken, timestamp, stepId, Number(dailyLimit)).first();
}

/**
 * Persist provider output only while the same unexpired lease still owns
 * the running step. A late provider response from a stale worker is discarded.
 */
export async function completeTaskStep(env, {
  taskId, stepId, leaseToken, outputJson,
  timestamp = new Date().toISOString()
} = {}) {
  if (!env?.DB?.prepare || !taskId || !stepId || !leaseToken || typeof outputJson !== "string") {
    throw new TypeError("D1, taskId, stepId, leaseToken and outputJson are required");
  }
  const result = await env.DB.prepare(
    "UPDATE task_steps SET status = 'completed', output_json = ?, error_code = NULL, updated_at = ? " +
    "WHERE id = ? AND task_id = ? AND status = 'running' " +
    "AND EXISTS (SELECT 1 FROM tasks WHERE id = ? AND lease_token = ? " +
    "AND status = 'running' AND lease_until > ?)"
  ).bind(outputJson, timestamp, stepId, taskId, taskId, leaseToken, timestamp).run();
  return changedRows(result) === 1;
}
