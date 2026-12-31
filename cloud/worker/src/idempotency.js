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

/**
 * Creates a durable task and its complete step plan in one D1 transaction.
 * D1 batch is atomic: if any step insert fails, the task row is rolled back too.
 * Duplicate idempotency keys never attach steps to the newly generated task ID.
 */
export async function insertTaskWithStepsOnce(env, task, steps) {
  if (!Array.isArray(steps)) throw new TypeError("Task steps must be an array");
  if (typeof env?.DB?.batch !== "function") {
    // Lightweight test/custom adapters may not expose D1 batch. Keep their
    // legacy behavior; Cloudflare D1 always takes the atomic branch below.
    const insertion = await insertTaskOnce(env, task);
    if (!insertion.created) return insertion;
    for (let index = 0; index < steps.length; index++) {
      const step = steps[index];
      await env.DB.prepare(
        "INSERT INTO task_steps (id, task_id, sequence_no, agent_id, instruction, depends_on_json, status, attempts, output_json, error_code, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'queued', 0, NULL, NULL, ?, ?)"
      ).bind(
        crypto.randomUUID(), task.id, index + 1, step.agentId, step.instruction,
        JSON.stringify(step.dependsOn || []), task.timestamp, task.timestamp
      ).run();
    }
    return insertion;
  }

  const {
    id, title, description = "", timestamp, orchestrated = 1,
    configJson = "{}", idempotencyKey = null, payloadJson = "{}"
  } = task;
  const statements = [env.DB.prepare(
    "INSERT OR IGNORE INTO tasks " +
    "(id, title, description, status, created_at, updated_at, orchestrated, config_json, result_summary, lease_until, idempotency_key, payload_json) " +
    "VALUES (?, ?, ?, 'queued', ?, ?, ?, ?, NULL, NULL, ?, ?)"
  ).bind(id, title, description, timestamp, timestamp, orchestrated, configJson, idempotencyKey, payloadJson)];

  for (let index = 0; index < steps.length; index++) {
    const step = steps[index];
    statements.push(env.DB.prepare(
      "INSERT INTO task_steps (id, task_id, sequence_no, agent_id, instruction, depends_on_json, status, attempts, output_json, error_code, created_at, updated_at) " +
      "SELECT ?, ?, ?, ?, ?, ?, 'queued', 0, NULL, NULL, ?, ? WHERE EXISTS (SELECT 1 FROM tasks WHERE id = ?)"
    ).bind(
      crypto.randomUUID(), id, index + 1, step.agentId, step.instruction,
      JSON.stringify(step.dependsOn || []), timestamp, timestamp, id
    ));
  }

  const results = await env.DB.batch(statements);
  if (Number(results?.[0]?.meta?.changes ?? 0) > 0) return { created: true };
  if (!idempotencyKey) throw new Error("TASK_INSERT_NOT_APPLIED");

  const existing = await env.DB.prepare(
    "SELECT id, title, description, status, created_at, payload_json FROM tasks WHERE idempotency_key = ? LIMIT 1"
  ).bind(idempotencyKey).first();
  if (!existing) throw new Error("TASK_INSERT_NOT_APPLIED");
  if (existing.payload_json !== payloadJson) return { created: false, conflict: true, task: existing };
  return { created: false, replayed: true, task: existing };
}
