/**
 * Worker-scoped memory and task profiles.
 * Replace this adapter with durable storage only after the database gate passes.
 */
const clone = (value) => structuredClone(value);
const requiredId = (value, label) => {
  if (typeof value !== "string" || !value.trim()) throw new TypeError(`${label} is required`);
  return value.trim();
};

export class InMemoryAgentStore {
  #profiles = new Map();
  #memories = new Map();
  #tasks = new Map();

  constructor({ maxTasksPerWorker = 500, maxMemoryEntries = 100, maxEntryBytes = 16 * 1024 } = {}) {
    for (const [name, value] of Object.entries({ maxTasksPerWorker, maxMemoryEntries, maxEntryBytes })) {
      if (!Number.isInteger(value) || value < 1) throw new TypeError(`${name} must be a positive integer`);
    }
    this.maxTasksPerWorker = maxTasksPerWorker;
    this.maxMemoryEntries = maxMemoryEntries;
    this.maxEntryBytes = maxEntryBytes;
  }

  ensureWorker({ worker, role, provider = null, model = null }) {
    worker = requiredId(worker, "worker");
    role = requiredId(role, "role");
    if (!this.#profiles.has(worker)) {
      this.#profiles.set(worker, {
        worker, role, provider, model, createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(), taskCount: 0
      });
      this.#memories.set(worker, []);
      this.#tasks.set(worker, new Map());
    } else {
      const prior = this.#profiles.get(worker);
      if (prior.role !== role) throw new TypeError(`Worker profile role mismatch: ${worker}`);
    }
    return this.getWorkerProfile(worker);
  }

  getWorkerProfile(worker) {
    const profile = this.#profiles.get(requiredId(worker, "worker"));
    return profile ? clone(profile) : null;
  }

  updateWorkerProfile(worker, patch = {}) {
    const current = this.#profiles.get(requiredId(worker, "worker"));
    if (!current) throw new TypeError(`Unknown worker: ${worker}`);
    const next = { ...current, ...clone(patch), worker: current.worker, role: current.role, updatedAt: new Date().toISOString() };
    this.#profiles.set(worker, next);
    return clone(next);
  }

  appendMemory(worker, entry, { limit = 100 } = {}) {
    worker = requiredId(worker, "worker");
    if (!this.#memories.has(worker)) throw new TypeError(`Unknown worker: ${worker}`);
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new TypeError("memory entry must be an object");
    if (!Number.isInteger(limit) || limit < 1) throw new TypeError("memory limit must be positive");
    const serialized = JSON.stringify(entry);
    if (new TextEncoder().encode(serialized).byteLength > this.maxEntryBytes) throw new TypeError("memory entry exceeds configured size limit");
    const memory = this.#memories.get(worker);
    memory.push({ ...clone(entry), createdAt: new Date().toISOString() });
    const effectiveLimit = Math.min(limit, this.maxMemoryEntries);
    if (memory.length > effectiveLimit) memory.splice(0, memory.length - effectiveLimit);
    return clone(memory.at(-1));
  }

  listMemory(worker, { limit = 50 } = {}) {
    worker = requiredId(worker, "worker");
    if (!this.#memories.has(worker)) throw new TypeError(`Unknown worker: ${worker}`);
    if (!Number.isInteger(limit) || limit < 1) throw new TypeError("memory limit must be positive");
    return clone(this.#memories.get(worker).slice(-limit));
  }

  saveTask(worker, taskId, record) {
    worker = requiredId(worker, "worker");
    taskId = requiredId(taskId, "taskId");
    const tasks = this.#tasks.get(worker);
    if (!tasks) throw new TypeError(`Unknown worker: ${worker}`);
    const previous = tasks.get(taskId);
    if (!previous && tasks.size >= this.maxTasksPerWorker) {
      const removable = [...tasks.entries()].find(([, item]) => ["completed", "failed", "rejected", "cancelled"].includes(item.status));
      if (!removable) throw new Error("Worker task profile capacity reached");
      tasks.delete(removable[0]);
    }
    const serialized = JSON.stringify(record);
    if (new TextEncoder().encode(serialized).byteLength > this.maxEntryBytes * 4) throw new TypeError("task profile exceeds configured size limit");
    tasks.set(taskId, {
      ...(previous ?? {}), ...clone(record), taskId, worker,
      updatedAt: new Date().toISOString()
    });
    if (!previous) {
      const profile = this.#profiles.get(worker);
      profile.taskCount += 1;
      profile.updatedAt = new Date().toISOString();
    }
    return clone(tasks.get(taskId));
  }

  getTask(worker, taskId) {
    const tasks = this.#tasks.get(requiredId(worker, "worker"));
    const record = tasks?.get(requiredId(taskId, "taskId"));
    return record ? clone(record) : null;
  }

  listTasks(worker, { limit = 50 } = {}) {
    const tasks = this.#tasks.get(requiredId(worker, "worker"));
    if (!tasks) throw new TypeError(`Unknown worker: ${worker}`);
    if (!Number.isInteger(limit) || limit < 1) throw new TypeError("task limit must be positive");
    return clone([...tasks.values()].slice(-limit).reverse());
  }
}
