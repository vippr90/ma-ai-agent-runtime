/**
 * Request-level idempotency for durable task creation.
 * A repeated key with the same normalized payload returns the original task;
 * reusing a key for different work is rejected.
 */
export function readIdempotencyKey(request) {
  const raw = request?.headers?.get?.("Idempotency-Key");
  if (raw == null || raw.trim() === "") return { valid: true, key: null };
  const key = raw.trim();
  if (key.length < 8 || key.length > 128 || !/^[A-Za-z0-9._:-]+$/.test(key)) {
    return { valid: false, error: "IDEMPOTENCY_KEY_INVALID" };
  }
  return { valid: true, key };
}

export async function insertTaskOnce(env, task) {
  const {
    id, title, description = "", timestamp, orchestrated = 1,
    configJson = "{}", idempotencyKey = null, payloadJson = "{}"
  } = task;
  const result = await env.DB.prepare(
    "INSERT OR IGNORE INTO tasks " +
    "(id, title, description, status, created_at, updated_at, orchestrated, config_json, result_summary, lease_until, idempotency_key, payload_json) " +
    "VALUES (?, ?, ?, 'queued', ?, ?, ?, ?, NULL, NULL, ?, ?)"
  ).bind(id, title, description, timestamp, timestamp, orchestrated, configJson, idempotencyKey, payloadJson).run();
  const changes = Number(result?.meta?.changes ?? 0);
  if (changes > 0) return { created: true };
  if (!idempotencyKey) throw new Error("TASK_INSERT_NOT_APPLIED");
  const existing = await env.DB.prepare(
    "SELECT id, title, description, status, created_at, payload_json FROM tasks WHERE idempotency_key = ? LIMIT 1"
  ).bind(idempotencyKey).first();
  if (!existing) throw new Error("TASK_INSERT_NOT_APPLIED");
  if (existing.payload_json !== payloadJson) return { created: false, conflict: true, task: existing };
  return { created: false, replayed: true, task: existing };
}
