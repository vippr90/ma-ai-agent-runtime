/**
 * Volatile queue for local orchestration and tests.
 * It is deliberately NOT a durable/offline queue. Do not substitute it for D1.
 */
export class InMemoryTaskQueue {
  #items = new Map();
  #sequence = 0;

  constructor({ maxItems = 500, maxTaskBytes = 32 * 1024 } = {}) {
    if (!Number.isInteger(maxItems) || maxItems < 1) throw new TypeError("maxItems must be positive");
    if (!Number.isInteger(maxTaskBytes) || maxTaskBytes < 1) throw new TypeError("maxTaskBytes must be positive");
    this.maxItems = maxItems;
    this.maxTaskBytes = maxTaskBytes;
  }

  enqueue({ taskId, worker, task, maxAttempts = 3 } = {}) {
    if (typeof taskId !== "string" || !taskId.trim()) throw new TypeError("taskId is required");
    if (typeof worker !== "string" || !worker.trim()) throw new TypeError("worker is required");
    if (this.#items.has(taskId)) throw new TypeError(`Duplicate taskId: ${taskId}`);
    if (this.#items.size >= this.maxItems) throw new Error("Task queue capacity reached");
    if (new TextEncoder().encode(JSON.stringify(task)).byteLength > this.maxTaskBytes) throw new TypeError("Queued task exceeds configured size limit");
    if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 10) throw new TypeError("maxAttempts must be 1-10");
    const item = {
      taskId, worker, task: structuredClone(task), status: "queued",
      attempts: 0, maxAttempts, sequence: ++this.#sequence,
      createdAt: new Date().toISOString(), leaseOwner: null, leaseExpiresAt: null
    };
    this.#items.set(taskId, item);
    return structuredClone(item);
  }

  leaseNext({ owner, leaseMs = 30000 } = {}) {
    if (typeof owner !== "string" || !owner.trim()) throw new TypeError("lease owner is required");
    if (!Number.isInteger(leaseMs) || leaseMs < 1000) throw new TypeError("leaseMs must be at least 1000");
    this.recoverExpired();
    const item = [...this.#items.values()]
      .filter((entry) => entry.status === "queued")
      .sort((a, b) => a.sequence - b.sequence)[0];
    if (!item) return null;
    item.status = "running";
    item.attempts += 1;
    item.leaseOwner = owner;
    item.leaseExpiresAt = new Date(Date.now() + leaseMs).toISOString();
    return structuredClone(item);
  }

  complete(taskId, owner, result) {
    const item = this.#owned(taskId, owner);
    item.status = "completed";
    item.result = structuredClone(result);
    item.leaseOwner = null;
    item.leaseExpiresAt = null;
    return structuredClone(item);
  }

  fail(taskId, owner, error) {
    const item = this.#owned(taskId, owner);
    item.error = { name: error?.name ?? "Error", message: error?.message ?? String(error) };
    item.status = item.attempts < item.maxAttempts ? "queued" : "failed";
    item.leaseOwner = null;
    item.leaseExpiresAt = null;
    return structuredClone(item);
  }

  recoverExpired(now = Date.now()) {
    let recovered = 0;
    for (const item of this.#items.values()) {
      if (item.status === "running" && Date.parse(item.leaseExpiresAt) <= now) {
        item.status = item.attempts < item.maxAttempts ? "queued" : "failed";
        item.leaseOwner = null;
        item.leaseExpiresAt = null;
        recovered += 1;
      }
    }
    return recovered;
  }

  get(taskId) {
    const item = this.#items.get(taskId);
    return item ? structuredClone(item) : null;
  }

  list({ status, limit = 100 } = {}) {
    if (!Number.isInteger(limit) || limit < 1) throw new TypeError("limit must be positive");
    return [...this.#items.values()]
      .filter((item) => !status || item.status === status)
      .sort((a, b) => a.sequence - b.sequence)
      .slice(0, limit)
      .map((item) => structuredClone(item));
  }

  #owned(taskId, owner) {
    const item = this.#items.get(taskId);
    if (!item || item.status !== "running" || item.leaseOwner !== owner) {
      throw new TypeError("Task lease is missing or owned by another worker");
    }
    return item;
  }
}
