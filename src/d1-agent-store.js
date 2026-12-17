/**
 * Durable workforce records for Cloudflare D1.
 * Pass an already-bound D1 database; this module never discovers or deploys resources.
 */
const id = (value, label) => {
  if (typeof value !== "string" || !value.trim()) throw new TypeError(`${label} is required`);
  return value.trim();
};
const json = (value, label, maxBytes) => {
  const encoded = JSON.stringify(value);
  if (encoded === undefined || new TextEncoder().encode(encoded).byteLength > maxBytes) {
    throw new TypeError(`${label} exceeds configured size limit or is not JSON serializable`);
  }
  return encoded;
};
const parse = (value, fallback = null) => value == null ? fallback : JSON.parse(value);
const now = () => new Date().toISOString();

export class D1AgentStore {
  constructor(db, { maxEntryBytes = 16 * 1024, maxMemoryEntries = 100 } = {}) {
    if (!db || typeof db.prepare !== "function" || typeof db.batch !== "function") throw new TypeError("A Cloudflare D1 binding with batch transactions is required");
    if (!Number.isInteger(maxEntryBytes) || maxEntryBytes < 256) throw new TypeError("maxEntryBytes must be at least 256");
    if (!Number.isInteger(maxMemoryEntries) || maxMemoryEntries < 1 || maxMemoryEntries > 1000) throw new TypeError("maxMemoryEntries must be between 1 and 1000");
    this.db = db;
    this.maxEntryBytes = maxEntryBytes;
    this.maxMemoryEntries = maxMemoryEntries;
  }

  async ensureWorker({ worker, role, provider = null, model = null }) {
    worker = id(worker, "worker"); role = id(role, "role");
    const existing = await this.db.prepare("SELECT role FROM worker_profiles WHERE worker_id = ?").bind(worker).first();
    if (existing && existing.role !== role) throw new TypeError(`Worker profile role mismatch: ${worker}`);
    const timestamp = now();
    await this.db.batch([
      this.db.prepare(`INSERT OR IGNORE INTO worker_profiles
        (worker_id, role, provider, model, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)`).bind(worker, role, provider, model, timestamp, timestamp),
      this.db.prepare("UPDATE worker_profiles SET provider=COALESCE(?, provider), model=COALESCE(?, model), updated_at=? WHERE worker_id=? AND role=?")
        .bind(provider, model, timestamp, worker, role)
    ]);
    const profile = await this.getWorkerProfile(worker);
    if (!profile || profile.role !== role) throw new TypeError(`Worker profile role mismatch: ${worker}`);
    return profile;
  }

  async getWorkerProfile(worker) {
    const row = await this.db.prepare("SELECT * FROM worker_profiles WHERE worker_id = ?").bind(id(worker, "worker")).first();
    return row ? { worker: row.worker_id, role: row.role, provider: row.provider, model: row.model,
      taskCount: row.task_count, createdAt: row.created_at, updatedAt: row.updated_at,
      profile: parse(row.profile_json, {}) } : null;
  }

  async updateWorkerProfile(worker, patch = {}) {
    worker = id(worker, "worker");
    const current = await this.getWorkerProfile(worker);
    if (!current) throw new TypeError(`Unknown worker: ${worker}`);
    if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw new TypeError("profile patch must be an object");
    const profile = { ...current.profile, ...patch };
    await this.db.prepare("UPDATE worker_profiles SET profile_json = ?, updated_at = ? WHERE worker_id = ?")
      .bind(json(profile, "worker profile", this.maxEntryBytes), now(), worker).run();
    return this.getWorkerProfile(worker);
  }

  async appendMemory(worker, entry, { limit = this.maxMemoryEntries } = {}) {
    worker = id(worker, "worker");
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new TypeError("memory entry must be an object");
    const timestamp = now();
    if (!Number.isInteger(limit) || limit < 1 || limit > this.maxMemoryEntries) throw new TypeError("memory limit is outside configured bounds");
    const memoryType = id(entry.type ?? "note", "memory type");
    if (memoryType.length > 80 || /[\\u0000-\\u001f\\u007f]/.test(memoryType)) throw new TypeError("memory type is invalid");
    const memoryId = crypto.randomUUID();
    const keep = Math.min(limit, this.maxMemoryEntries);
    await this.db.batch([
      this.db.prepare(`INSERT INTO worker_memory (memory_id, worker_id, memory_type, content_json, created_at)
        VALUES (?, ?, ?, ?, ?)`).bind(memoryId, worker, memoryType,
        json(entry, "memory entry", this.maxEntryBytes), timestamp),
      this.db.prepare(`DELETE FROM worker_memory WHERE worker_id = ? AND memory_id NOT IN
        (SELECT memory_id FROM worker_memory WHERE worker_id = ? ORDER BY created_at DESC, memory_id DESC LIMIT ?)`)
        .bind(worker, worker, keep)
    ]);
    return { ...structuredClone(entry), createdAt: timestamp };
  }

  async listMemory(worker, { limit = 50 } = {}) {
    if (!Number.isInteger(limit) || limit < 1 || limit > this.maxMemoryEntries) throw new TypeError("memory limit is outside configured bounds");
    const result = await this.db.prepare(`SELECT content_json, created_at FROM worker_memory
      WHERE worker_id = ? ORDER BY created_at DESC, memory_id DESC LIMIT ?`).bind(id(worker, "worker"), limit).all();
    return (result.results ?? []).reverse().map((row) => ({ ...parse(row.content_json), createdAt: row.created_at }));
  }

  async saveTask(worker, taskId, record) {
    worker = id(worker, "worker"); taskId = id(taskId, "taskId");
    if (!record || typeof record !== "object" || Array.isArray(record)) throw new TypeError("task record must be an object");
    const previous = await this.getTask(worker, taskId);
    const timestamp = now();
    const taskJson = json(record.task ?? previous?.task ?? {}, "task", this.maxEntryBytes * 4);
    const resultJson = record.result === undefined ? previous?.result ?? null : json(record.result, "result", this.maxEntryBytes * 4);
    const reviewJson = record.review === undefined ? previous?.review ?? null : json(record.review, "review", this.maxEntryBytes);
    const errorJson = record.error === undefined ? null : json(record.error, "task error", this.maxEntryBytes);
    const startedAt = record.startedAt ?? previous?.startedAt ?? null;
    const completedAt = record.completedAt ?? previous?.completedAt ?? null;
    const status = record.status ?? previous?.status ?? "queued";
    const createdAt = previous?.createdAt ?? timestamp;
    const allowedStatuses = new Set(["queued", "running", "reviewing", "needs_review", "approved", "rejected", "completed", "failed", "cancelled"]);
    if (!allowedStatuses.has(status)) throw new TypeError("Unsupported worker task status");
    const attemptCount = record.attemptCount ?? previous?.attemptCount ?? 0;
    if (!Number.isInteger(attemptCount) || attemptCount < 0) throw new TypeError("attemptCount must be a non-negative integer");
    await this.db.batch([
      this.db.prepare(`INSERT INTO worker_task_profiles
        (task_id, worker_id, status, task_json, result_json, review_json, error_json, started_at, completed_at, attempt_count, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(worker_id, task_id) DO UPDATE SET status=excluded.status, task_json=excluded.task_json,
        result_json=COALESCE(excluded.result_json, worker_task_profiles.result_json),
        review_json=COALESCE(excluded.review_json, worker_task_profiles.review_json),
        error_json=excluded.error_json, started_at=COALESCE(excluded.started_at, worker_task_profiles.started_at),
        completed_at=COALESCE(excluded.completed_at, worker_task_profiles.completed_at),
        attempt_count=excluded.attempt_count, updated_at=excluded.updated_at`)
        .bind(taskId, worker, status, taskJson, resultJson, reviewJson, errorJson, startedAt, completedAt, attemptCount, createdAt, timestamp),
      this.db.prepare(`UPDATE worker_profiles SET task_count =
        (SELECT COUNT(*) FROM worker_task_profiles WHERE worker_id = ?), updated_at = ? WHERE worker_id = ?`)
        .bind(worker, timestamp, worker)
    ]);
    return this.getTask(worker, taskId);
  }

  async getTask(worker, taskId) {
    const row = await this.db.prepare("SELECT * FROM worker_task_profiles WHERE worker_id = ? AND task_id = ?")
      .bind(id(worker, "worker"), id(taskId, "taskId")).first();
    return row ? { taskId: row.task_id, worker: row.worker_id, status: row.status, task: parse(row.task_json, {}),
      result: parse(row.result_json), review: parse(row.review_json), error: parse(row.error_json), startedAt: row.started_at, completedAt: row.completed_at, attemptCount: row.attempt_count,
      createdAt: row.created_at, updatedAt: row.updated_at } : null;
  }

  async listTasks(worker, { limit = 50 } = {}) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new TypeError("task limit must be between 1 and 1000");
    const result = await this.db.prepare(`SELECT * FROM worker_task_profiles WHERE worker_id = ?
      ORDER BY updated_at DESC LIMIT ?`).bind(id(worker, "worker"), limit).all();
    return (result.results ?? []).map((row) => ({ taskId: row.task_id, worker: row.worker_id, status: row.status,
      task: parse(row.task_json, {}), result: parse(row.result_json), review: parse(row.review_json), error: parse(row.error_json), startedAt: row.started_at, completedAt: row.completed_at,
      attemptCount: row.attempt_count, createdAt: row.created_at, updatedAt: row.updated_at }));
  }
}
