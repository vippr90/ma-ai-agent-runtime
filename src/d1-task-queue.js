/**
 * Durable lease queue for Cloudflare D1.
 * Claiming is a single conditional UPDATE, so concurrent runners cannot own one task.
 */
const required = (value, label) => {
  if (typeof value !== "string" || !value.trim()) throw new TypeError(`${label} is required`);
  return value.trim();
};
const isoNow = () => new Date().toISOString();
const decode = (row) => row ? ({
  taskId: row.task_id, worker: row.worker_id, task: JSON.parse(row.task_json), result: row.result_json ? JSON.parse(row.result_json) : null,
  status: row.status, priority: row.priority, attempts: row.attempt_count,
  maxAttempts: row.max_attempts, leaseOwner: row.lease_owner,
  leaseExpiresAt: row.lease_expires_at, error: row.last_error_json ? JSON.parse(row.last_error_json) : null,
  createdAt: row.created_at, updatedAt: row.updated_at
}) : null;

export class D1TaskQueue {
  constructor(db, { maxTaskBytes = 32 * 1024 } = {}) {
    if (!db || typeof db.prepare !== "function") throw new TypeError("A Cloudflare D1 binding is required");
    this.db = db;
    this.maxTaskBytes = maxTaskBytes;
  }

  async enqueue({ taskId, worker, task, maxAttempts = 3, priority = 0 } = {}) {
    taskId = required(taskId, "taskId"); worker = required(worker, "worker");
    const taskJson = JSON.stringify(task);
    if (taskJson === undefined || new TextEncoder().encode(taskJson).byteLength > this.maxTaskBytes) {
      throw new TypeError("Queued task exceeds configured size limit or is not JSON serializable");
    }
    if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 10) throw new TypeError("maxAttempts must be 1-10");
    if (!Number.isInteger(priority)) throw new TypeError("priority must be an integer");
    const timestamp = isoNow();
    await this.db.prepare(`INSERT INTO workforce_queue
      (task_id, worker_id, task_json, status, priority, attempt_count, max_attempts, created_at, updated_at)
      VALUES (?, ?, ?, 'queued', ?, 0, ?, ?, ?)`)
      .bind(taskId, worker, taskJson, priority, maxAttempts, timestamp, timestamp).run();
    return this.get(taskId);
  }

  async leaseNext({ owner, leaseMs = 60000 } = {}) {
    owner = required(owner, "lease owner");
    await this.recoverExpired();
    if (!Number.isInteger(leaseMs) || leaseMs < 1000) throw new TypeError("leaseMs must be at least 1000");
    const timestamp = isoNow();
    const expiry = new Date(Date.now() + leaseMs).toISOString();
    const row = await this.db.prepare(`UPDATE workforce_queue
      SET status='running', attempt_count=attempt_count+1, lease_owner=?, lease_expires_at=?, updated_at=?
      WHERE task_id = (
        SELECT task_id FROM workforce_queue
        WHERE status='queued'
        ORDER BY priority DESC, created_at ASC
        LIMIT 1
      ) AND status='queued'
      RETURNING *`).bind(owner, expiry, timestamp).first();
    return decode(row);
  }

  async heartbeat(taskId, owner, leaseMs = 60000) {
    if (!Number.isInteger(leaseMs) || leaseMs < 1000) throw new TypeError("leaseMs must be at least 1000");
    const timestamp = isoNow();
    const expiry = new Date(Date.now() + leaseMs).toISOString();
    const result = await this.db.prepare(`UPDATE workforce_queue SET lease_expires_at=?, updated_at=?
      WHERE task_id=? AND status='running' AND lease_owner=? AND lease_expires_at > ?`)
      .bind(expiry, timestamp, required(taskId, "taskId"), required(owner, "lease owner"), timestamp).run();
    if (!result.meta?.changes) throw new TypeError("Task lease is missing, expired, or owned by another runner");
    return this.get(taskId);
  }

  async complete(taskId, owner, result) {
    const resultJson = JSON.stringify(result);
    if (resultJson === undefined || new TextEncoder().encode(resultJson).byteLength > this.maxTaskBytes * 4) {
      throw new TypeError("Task result exceeds configured size limit or is not JSON serializable");
    }
    const timestamp = isoNow();
    const updated = await this.db.prepare(`UPDATE workforce_queue SET status='completed', result_json=?,
      last_error_json=NULL, lease_owner=NULL, lease_expires_at=NULL, updated_at=?
      WHERE task_id=? AND status='running' AND lease_owner=? AND lease_expires_at > ?`)
      .bind(resultJson, timestamp, required(taskId, "taskId"), required(owner, "lease owner"), timestamp).run();
    if (!updated.meta?.changes) throw new TypeError("Task lease is missing, expired, or owned by another runner");
    await this.db.prepare("UPDATE worker_task_profiles SET result_json=?, status='completed', updated_at=? WHERE worker_id=(SELECT worker_id FROM workforce_queue WHERE task_id=?) AND task_id=?")
      .bind(resultJson, timestamp, taskId, taskId).run();
    return this.get(taskId);
  }

  async needsReview(taskId, owner, result, review) {
    const timestamp = isoNow();
    const resultJson = JSON.stringify({ result, review });
    if (new TextEncoder().encode(resultJson).byteLength > this.maxTaskBytes * 4) {
      throw new TypeError("Task review payload exceeds configured size limit");
    }
    const workerTaskStatus = review?.status === "rejected" ? "rejected" : "needs_review";
    const updated = await this.db.prepare(`UPDATE workforce_queue SET status='needs_review', result_json=?,
      lease_owner=NULL, lease_expires_at=NULL, updated_at=?
      WHERE task_id=? AND status='running' AND lease_owner=? AND lease_expires_at > ?`)
      .bind(resultJson, timestamp, required(taskId, "taskId"), required(owner, "lease owner"), timestamp).run();
    if (!updated.meta?.changes) throw new TypeError("Task lease is missing, expired, or owned by another runner");
    await this.db.prepare("UPDATE worker_task_profiles SET status=?, result_json=?, review_json=?, updated_at=? WHERE worker_id=(SELECT worker_id FROM workforce_queue WHERE task_id=?) AND task_id=?")
      .bind(workerTaskStatus, JSON.stringify(result), JSON.stringify(review), timestamp, taskId, taskId).run();
    return this.get(taskId);
  }

  async defer(taskId, owner) {
    const timestamp = isoNow();
    const updated = await this.db.prepare(`UPDATE workforce_queue
      SET status='queued', attempt_count=MAX(attempt_count-1, 0),
      lease_owner=NULL, lease_expires_at=NULL, updated_at=?
      WHERE task_id=? AND status='running' AND lease_owner=? AND lease_expires_at > ?`)
      .bind(timestamp, required(taskId, "taskId"), required(owner, "lease owner"), timestamp).run();
    if (!updated.meta?.changes) throw new TypeError("Task lease is missing, expired, or owned by another runner");
    return this.get(taskId);
  }

  async fail(taskId, owner, error) {
    const item = await this.get(taskId);
    if (!item || item.status !== "running" || item.leaseOwner !== owner || Date.parse(item.leaseExpiresAt) <= Date.now()) {
      throw new TypeError("Task lease is missing, expired, or owned by another runner");
    }
    const status = item.attempts < item.maxAttempts ? "queued" : "failed";
    const timestamp = isoNow();
    const errorJson = JSON.stringify({ name: error?.name ?? "Error", message: String(error?.message ?? error).slice(0, 1000) });
    const updated = await this.db.prepare(`UPDATE workforce_queue SET status=?, last_error_json=?,
      lease_owner=NULL, lease_expires_at=NULL, updated_at=?
      WHERE task_id=? AND status='running' AND lease_owner=? AND lease_expires_at > ?`)
      .bind(status, errorJson, timestamp, taskId, owner, timestamp).run();
    if (!updated.meta?.changes) throw new TypeError("Task lease is missing, expired, or owned by another runner");
    return this.get(taskId);
  }

  async recoverExpired() {
    const timestamp = isoNow();
    const result = await this.db.prepare(`UPDATE workforce_queue
      SET status=CASE WHEN attempt_count < max_attempts THEN 'queued' ELSE 'failed' END,
      lease_owner=NULL, lease_expires_at=NULL, updated_at=?
      WHERE status='running' AND lease_expires_at <= ?`).bind(timestamp, timestamp).run();
    const recovered = result.meta?.changes ?? 0;
    await this.db.prepare("UPDATE worker_task_profiles SET status = ?, updated_at = ? WHERE task_id IN (SELECT task_id FROM workforce_queue WHERE status = ? AND updated_at = ?)")
      .bind("failed", timestamp, "failed", timestamp).run();
    return recovered;
  }

  async get(taskId) {
    const row = await this.db.prepare("SELECT * FROM workforce_queue WHERE task_id=?").bind(required(taskId, "taskId")).first();
    return decode(row);
  }

  async list({ status = null, limit = 100 } = {}) {
    if (!Number.isInteger(limit) || limit < 1) throw new TypeError("limit must be positive");
    const result = status
      ? await this.db.prepare("SELECT * FROM workforce_queue WHERE status=? ORDER BY priority DESC, created_at ASC LIMIT ?").bind(status, limit).all()
      : await this.db.prepare("SELECT * FROM workforce_queue ORDER BY priority DESC, created_at ASC LIMIT ?").bind(limit).all();
    return (result.results ?? []).map(decode);
  }
}
