/**
 * Fail closed when a task is reclaimed after its worker lease expires.
 *
 * A provider request may have completed even if the Worker crashed before
 * persisting its output. Replaying that step could duplicate side effects or
 * consume provider quota again, so uncertain in-flight steps are terminalized.
 */
export async function failInterruptedSteps(env, taskId, leaseToken, timestamp = new Date().toISOString()) {
  if (!env?.DB?.prepare || typeof taskId !== "string" || !taskId || typeof leaseToken !== "string" || !leaseToken) {
    throw new TypeError("D1, taskId and leaseToken are required");
  }
  const result = await env.DB.prepare(
    "UPDATE task_steps SET status = 'failed', error_code = 'WORKER_INTERRUPTED', updated_at = ? " +
    "WHERE task_id = ? AND status = 'running' " +
    "AND EXISTS (SELECT 1 FROM tasks WHERE tasks.id = task_steps.task_id " +
    "AND tasks.lease_token = ? AND tasks.status = 'running')"
  ).bind(timestamp, taskId, leaseToken).run();
  const changed = Number(result?.meta?.changes ?? 0);
  return Number.isFinite(changed) && changed > 0 ? changed : 0;
}
