/**
 * Durable lease queue for Cloudflare D1.
 * Claiming is a single conditional UPDATE, so concurrent runners cannot own one task.
 */
import { canonicalJson } from "./json.js";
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
    if (!db || typeof db.prepare !== "function" || typeof db.batch !== "function") throw new TypeError("A Cloudflare D1 binding with batch transactions is required");
    if (!Number.isInteger(maxTaskBytes) || maxTaskBytes < 256) throw new TypeError("maxTaskBytes must be at least 256");
    this.db = db;
    this.maxTaskBytes = maxTaskBytes;
  }

  async enqueue({ taskId, worker, task, maxAttempts = 3, priority = 0 } = {}) {
    taskId = required(taskId, "taskId"); worker = required(worker, "worker");
    if (taskId.length > 128 || worker.length > 80) throw new TypeError("taskId or worker exceeds configured identifier length");
    if (!task || typeof task !== "object" || Array.isArray(task)) throw new TypeError("Queued task must be an object");
    const taskJson = JSON.stringify(task);
    if (taskJson === undefined || new TextEncoder().encode(taskJson).byteLength > this.maxTaskBytes) {
      throw new TypeError("Queued task exceeds configured size limit or is not JSON serializable");
    }
    if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 10) throw new TypeError("maxAttempts must be 1-10");
    if (!Number.isInteger(priority)) throw new TypeError("priority must be an integer");
    const existing = await this.get(taskId);
    if (existing) {
      if (existing.worker === worker && existing.maxAttempts === maxAttempts && existing.priority === priority && canonicalJson(existing.task) === canonicalJson(JSON.parse(taskJson))) {
        return { ...existing, idempotentReplay: true };
      }
      const conflict = new TypeError("Task ID already exists with a different worker or payload");
      conflict.code = "IDEMPOTENCY_CONFLICT";
      throw conflict;
    }
    const timestamp = isoNow();
    try {
      await this.db.prepare(`INSERT INTO workforce_queue
        (task_id, worker_id, task_json, status, priority, attempt_count, max_attempts, created_at, updated_at)
        VALUES (?, ?, ?, 'queued', ?, 0, ?, ?, ?)`)
        .bind(taskId, worker, taskJson, priority, maxAttempts, timestamp, timestamp).run();
    } catch (error) {
      // Resolve the unique-ID race: a concurrent identical request is a replay, not a second task.
      const raced = await this.get(taskId);
      if (raced && raced.worker === worker && raced.maxAttempts === maxAttempts && raced.priority === priority && canonicalJson(raced.task) === canonicalJson(JSON.parse(taskJson))) {
        return { ...raced, idempotentReplay: true };
      }
      if (raced) {
        const conflict = new TypeError("Task ID already exists with a different worker or payload");
        conflict.code = "IDEMPOTENCY_CONFLICT";
        throw conflict;
      }
      throw error;
    }
    return this.get(taskId);
  }

  async leaseNext({ owner, leaseMs = 60000, recoverExpiredBeforeClaim = true } = {}) {
    owner = required(owner, "lease owner");
    if (typeof recoverExpiredBeforeClaim !== "boolean") throw new TypeError("recoverExpiredBeforeClaim must be a boolean");
    if (owner.length > 128) throw new TypeError("lease owner exceeds configured identifier length");
    if (!Number.isInteger(leaseMs) || leaseMs < 1000 || leaseMs > 3600000) throw new TypeError("leaseMs must be between 1000 and 3600000");
    if (recoverExpiredBeforeClaim) await this.recoverExpired();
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

  async cancel(taskId) {
    const id = required(taskId, "taskId");
    const timestamp = isoNow();
    // A terminal specialist result wins over cancellation so a runner restart
    // can still reconcile already-completed work instead of losing it.
    const results = await this.db.batch([
      this.db.prepare(`UPDATE workforce_queue SET status='cancelled',
        lease_owner=NULL, lease_expires_at=NULL, updated_at=?
        WHERE task_id=? AND status IN ('queued','running')
          AND NOT EXISTS (SELECT 1 FROM worker_task_profiles
            WHERE task_id=? AND worker_id=workforce_queue.worker_id
              AND status IN ('completed','needs_review','rejected'))`)
        .bind(timestamp, id, id),
      this.db.prepare(`UPDATE worker_task_profiles SET status='cancelled',
        completed_at=?, updated_at=?
        WHERE task_id=? AND status NOT IN ('completed','needs_review','rejected')
          AND EXISTS (SELECT 1 FROM workforce_queue
            WHERE task_id=? AND worker_id=worker_task_profiles.worker_id AND status='cancelled')`)
        .bind(timestamp, timestamp, id, id)
    ]);
    const item = await this.get(id);
    return { cancelled: (results[0]?.meta?.changes ?? 0) === 1, task: item };
  }

  async heartbeat(taskId, owner, leaseMs = 60000) {
    if (!Number.isInteger(leaseMs) || leaseMs < 1000 || leaseMs > 3600000) throw new TypeError("leaseMs must be between 1000 and 3600000");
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
    const id = required(taskId, "taskId");
    const leaseOwner = required(owner, "lease owner");
    const results = await this.db.batch([
      this.db.prepare(`UPDATE workforce_queue SET status='completed', result_json=?,
        last_error_json=NULL, lease_owner=NULL, lease_expires_at=NULL, updated_at=?
        WHERE task_id=? AND status='running' AND lease_owner=? AND lease_expires_at > ?
          AND EXISTS (SELECT 1 FROM worker_task_profiles
            WHERE task_id=? AND worker_id=workforce_queue.worker_id)`)
        .bind(resultJson, timestamp, id, leaseOwner, timestamp, id),
      this.db.prepare(`UPDATE worker_task_profiles SET result_json=?, status='completed', updated_at=?
        WHERE task_id=? AND worker_id=(SELECT worker_id FROM workforce_queue WHERE task_id=?)
          AND EXISTS (SELECT 1 FROM workforce_queue
            WHERE task_id=? AND status='completed' AND result_json=? AND updated_at=?)`)
        .bind(resultJson, timestamp, id, id, id, resultJson, timestamp)
    ]);
    if (!results[0]?.meta?.changes) throw new TypeError("Task lease is missing, expired, or owned by another runner");
    return this.get(taskId);
  }

  async needsReview(taskId, owner, result, review) {
    const timestamp = isoNow();
    const resultJson = JSON.stringify({ result, review });
    if (new TextEncoder().encode(resultJson).byteLength > this.maxTaskBytes * 4) {
      throw new TypeError("Task review payload exceeds configured size limit");
    }
    const workerTaskStatus = review?.status === "rejected" ? "rejected" : "needs_review";
    const id = required(taskId, "taskId");
    const leaseOwner = required(owner, "lease owner");
    const resultOnlyJson = JSON.stringify(result);
    const reviewJson = JSON.stringify(review);
    const results = await this.db.batch([
      this.db.prepare(`UPDATE workforce_queue SET status='needs_review', result_json=?,
        lease_owner=NULL, lease_expires_at=NULL, updated_at=?
        WHERE task_id=? AND status='running' AND lease_owner=? AND lease_expires_at > ?
          AND EXISTS (SELECT 1 FROM worker_task_profiles
            WHERE task_id=? AND worker_id=workforce_queue.worker_id)`)
        .bind(resultJson, timestamp, id, leaseOwner, timestamp, id),
      this.db.prepare(`UPDATE worker_task_profiles SET status=?, result_json=?, review_json=?, updated_at=?
        WHERE task_id=? AND worker_id=(SELECT worker_id FROM workforce_queue WHERE task_id=?)
          AND EXISTS (SELECT 1 FROM workforce_queue
            WHERE task_id=? AND status='needs_review' AND result_json=? AND updated_at=?)`)
        .bind(workerTaskStatus, resultOnlyJson, reviewJson, timestamp, id, id, id, resultJson, timestamp)
    ]);
    if (!results[0]?.meta?.changes) throw new TypeError("Task lease is missing, expired, or owned by another runner");
    return this.get(taskId);
  }

  async defer(taskId, owner) {
    const timestamp = isoNow();
    const id = required(taskId, "taskId");
    const leaseOwner = required(owner, "lease owner");
    const results = await this.db.batch([
      this.db.prepare(`UPDATE workforce_queue
        SET status='queued', attempt_count=MAX(attempt_count-1, 0),
        lease_owner=NULL, lease_expires_at=NULL, updated_at=?
        WHERE task_id=? AND status='running' AND lease_owner=? AND lease_expires_at > ?`)
        .bind(timestamp, id, leaseOwner, timestamp),
      this.db.prepare(`UPDATE worker_task_profiles SET status='queued', updated_at=?
        WHERE task_id=? AND worker_id=(SELECT worker_id FROM workforce_queue WHERE task_id=?)
          AND EXISTS (SELECT 1 FROM workforce_queue
            WHERE task_id=? AND status='queued' AND updated_at=? AND lease_owner IS NULL)`)
        .bind(timestamp, id, id, id, timestamp)
    ]);
    if (!results[0]?.meta?.changes) throw new TypeError("Task lease is missing, expired, or owned by another runner");
    return this.get(taskId);
  }

  async fail(taskId, owner, error) {
    taskId = required(taskId, "taskId"); owner = required(owner, "lease owner");
    const item = await this.get(taskId);
    if (!item || item.status !== "running" || item.leaseOwner !== owner || Date.parse(item.leaseExpiresAt) <= Date.now()) {
      throw new TypeError("Task lease is missing, expired, or owned by another runner");
    }
    const status = item.attempts < item.maxAttempts ? "queued" : "failed";
    const timestamp = isoNow();
    const errorJson = JSON.stringify({ name: error?.name ?? "Error", message: String(error?.message ?? error).slice(0, 1000) });
    const results = await this.db.batch([
      this.db.prepare(`UPDATE workforce_queue SET status=?, last_error_json=?,
        lease_owner=NULL, lease_expires_at=NULL, updated_at=?
        WHERE task_id=? AND status='running' AND lease_owner=? AND lease_expires_at > ?`)
        .bind(status, errorJson, timestamp, taskId, owner, timestamp),
      this.db.prepare(`UPDATE worker_task_profiles SET status=?, error_json=?, updated_at=?
        WHERE task_id=? AND worker_id=(SELECT worker_id FROM workforce_queue WHERE task_id=?)
          AND EXISTS (SELECT 1 FROM workforce_queue
            WHERE task_id=? AND status=? AND updated_at=? AND lease_owner IS NULL)`)
        .bind(status, errorJson, timestamp, taskId, taskId, taskId, status, timestamp)
    ]);
    if (!results[0]?.meta?.changes) throw new TypeError("Task lease is missing, expired, or owned by another runner");
    return this.get(taskId);
  }

  async recoverExpired() {
    const timestamp = isoNow();
    const results = await this.db.batch([
      // If the specialist already durably saved an accepted/reviewable result,
      // re-queue only for runner reconciliation; never spend another model run.
      this.db.prepare(`UPDATE workforce_queue
        SET status=CASE
          WHEN EXISTS (SELECT 1 FROM worker_task_profiles p
            WHERE p.task_id=workforce_queue.task_id AND p.worker_id=workforce_queue.worker_id
              AND p.status IN ('completed','needs_review','rejected')) THEN 'queued'
          WHEN attempt_count < max_attempts THEN 'queued' ELSE 'failed' END,
        lease_owner=NULL, lease_expires_at=NULL, updated_at=?
        WHERE status='running' AND lease_expires_at <= ?`).bind(timestamp, timestamp),
      // Preserve durable terminal worker results so D1WorkforceRunner can reconcile them.
      this.db.prepare(`UPDATE worker_task_profiles SET status=CASE
          WHEN status IN ('completed','needs_review','rejected') THEN status
          ELSE (SELECT status FROM workforce_queue WHERE workforce_queue.task_id=worker_task_profiles.task_id
            AND workforce_queue.worker_id=worker_task_profiles.worker_id) END, updated_at=?
        WHERE EXISTS (SELECT 1 FROM workforce_queue
          WHERE workforce_queue.task_id=worker_task_profiles.task_id
            AND workforce_queue.worker_id=worker_task_profiles.worker_id
            AND status IN ('queued','failed') AND updated_at=? AND lease_owner IS NULL)`)
        .bind(timestamp, timestamp)
    ]);
    return results[0]?.meta?.changes ?? 0;
  }

  async get(taskId) {
    const row = await this.db.prepare("SELECT * FROM workforce_queue WHERE task_id=?").bind(required(taskId, "taskId")).first();
    return decode(row);
  }

  async list({ status = null, limit = 100 } = {}) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new TypeError("limit must be between 1 and 1000");
    const allowedStatuses = new Set(["queued", "running", "needs_review", "completed", "failed", "cancelled"]);
    if (status !== null && !allowedStatuses.has(status)) throw new TypeError("Unsupported queue status");
    const result = status
      ? await this.db.prepare("SELECT * FROM workforce_queue WHERE status=? ORDER BY priority DESC, created_at ASC LIMIT ?").bind(status, limit).all()
      : await this.db.prepare("SELECT * FROM workforce_queue ORDER BY priority DESC, created_at ASC LIMIT ?").bind(limit).all();
    return (result.results ?? []).map(decode);
  }
}
