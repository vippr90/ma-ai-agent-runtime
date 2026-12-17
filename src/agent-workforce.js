/**
 * Small, bounded delegation layer for MA's specialist workers.
 * The worker's execute function may call an AI provider adapter, but this
 * package deliberately does not select or pay for a model/provider.
 */
export class AgentWorkforce {
  #workers = new Map();
  #active = new Map();

  constructor({ maxConcurrent = 3 } = {}) {
    if (!Number.isInteger(maxConcurrent) || maxConcurrent < 1) {
      throw new TypeError("maxConcurrent must be a positive integer");
    }
    this.maxConcurrent = maxConcurrent;
  }

  register({ name, role, execute, maxConcurrent = 1 }) {
    if (typeof name !== "string" || !name.trim()) throw new TypeError("worker name is required");
    if (typeof role !== "string" || !role.trim()) throw new TypeError("worker role is required");
    if (typeof execute !== "function") throw new TypeError("worker execute must be a function");
    if (!Number.isInteger(maxConcurrent) || maxConcurrent < 1) {
      throw new TypeError("worker maxConcurrent must be a positive integer");
    }
    if (this.#workers.has(name)) throw new TypeError(`Worker already registered: ${name}`);
    this.#workers.set(name, Object.freeze({ name, role, execute, maxConcurrent }));
    this.#active.set(name, 0);
    return this;
  }

  list() {
    return [...this.#workers.values()].map(({ name, role, maxConcurrent }) => ({
      name, role, maxConcurrent, active: this.#active.get(name)
    }));
  }

  async delegate({ worker, taskId, task, signal } = {}) {
    const specialist = this.#workers.get(worker);
    if (!specialist) throw new TypeError(`Worker not registered: ${worker}`);
    if (typeof taskId !== "string" || !taskId.trim()) throw new TypeError("taskId is required");
    if (signal?.aborted) throw new DOMException("Task aborted", "AbortError");
    const totalActive = [...this.#active.values()].reduce((sum, count) => sum + count, 0);
    if (totalActive >= this.maxConcurrent) {
      return { status: "busy", taskId, worker, reason: "workforce concurrency limit reached" };
    }
    if (this.#active.get(worker) >= specialist.maxConcurrent) {
      return { status: "busy", taskId, worker, reason: "worker concurrency limit reached" };
    }

    this.#active.set(worker, this.#active.get(worker) + 1);
    try {
      const result = await specialist.execute(structuredClone(task), {
        taskId, worker: specialist.name, role: specialist.role, signal
      });
      return { status: "completed", taskId, worker, result };
    } catch (error) {
      return {
        status: "failed", taskId, worker,
        error: { name: error?.name ?? "Error", message: error?.message ?? String(error) }
      };
    } finally {
      this.#active.set(worker, this.#active.get(worker) - 1);
    }
  }
}
