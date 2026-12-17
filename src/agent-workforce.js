/**
 * Bounded delegation, worker-scoped memory, and independent hand-off review.
 * A worker is accepted only after the configured reviewer approves its result.
 */
import { InMemoryAgentStore } from "./agent-store.js";

export class AgentWorkforce {
  #workers = new Map();
  #active = new Map();
  #runningTaskIds = new Set();

  constructor({ maxConcurrent = 3, store = new InMemoryAgentStore(), reviewer = null, requireReview = true } = {}) {
    if (!Number.isInteger(maxConcurrent) || maxConcurrent < 1) {
      throw new TypeError("maxConcurrent must be a positive integer");
    }
    if (!store || typeof store.ensureWorker !== "function" || typeof store.appendMemory !== "function") {
      throw new TypeError("store must implement the agent store contract");
    }
    if (reviewer !== null && typeof reviewer !== "function") throw new TypeError("reviewer must be a function");
    if (requireReview && !reviewer) throw new TypeError("an independent reviewer is required when requireReview is enabled");
    this.maxConcurrent = maxConcurrent;
    this.store = store;
    this.reviewer = reviewer;
    this.requireReview = requireReview;
  }

  async register({ name, role, execute, maxConcurrent = 1, provider = null, model = null }) {
    if (typeof name !== "string" || !name.trim()) throw new TypeError("worker name is required");
    if (typeof role !== "string" || !role.trim()) throw new TypeError("worker role is required");
    if (typeof execute !== "function") throw new TypeError("worker execute must be a function");
    if (!Number.isInteger(maxConcurrent) || maxConcurrent < 1) {
      throw new TypeError("worker maxConcurrent must be a positive integer");
    }
    if (this.#workers.has(name)) throw new TypeError(`Worker already registered: ${name}`);
    const profile = await this.store.ensureWorker({ worker: name, role, provider, model });
    this.#workers.set(name, Object.freeze({ name, role, execute, maxConcurrent, provider, model }));
    this.#active.set(name, 0);
    return profile;
  }

  async list() {
    return Promise.all([...this.#workers.values()].map(async ({ name, role, maxConcurrent, provider, model }) => ({
      name, role, maxConcurrent, provider, model, active: this.#active.get(name),
      profile: await this.store.getWorkerProfile?.(name) ?? null
    })));
  }

  async delegate({ worker, taskId, task, signal, resume = false } = {}) {
    const specialist = this.#workers.get(worker);
    if (!specialist) throw new TypeError(`Worker not registered: ${worker}`);
    if (typeof taskId !== "string" || !taskId.trim()) throw new TypeError("taskId is required");
    taskId = taskId.trim();
    if (signal?.aborted) throw new DOMException("Task aborted", "AbortError");
    const taskKey = JSON.stringify([worker, taskId]);
    if (this.#runningTaskIds.has(taskKey)) {
      return { status: "busy", taskId, worker, reason: "this task is already running for the worker" };
    }
    const totalActive = [...this.#active.values()].reduce((sum, count) => sum + count, 0);
    if (totalActive >= this.maxConcurrent) {
      return { status: "busy", taskId, worker, reason: "workforce concurrency limit reached" };
    }
    if (this.#active.get(worker) >= specialist.maxConcurrent) {
      return { status: "busy", taskId, worker, reason: "worker concurrency limit reached" };
    }

    // Reserve both worker capacity and task identity before any asynchronous storage read.
    this.#runningTaskIds.add(taskKey);
    this.#active.set(worker, this.#active.get(worker) + 1);
    try {
      // Each specialist sees only its own memory and task history.
      const memory = await this.store.listMemory?.(worker, { limit: 20 }) ?? [];
      const priorTask = await this.store.getTask?.(worker, taskId) ?? null;
      if (priorTask && !(resume && ["failed", "running", "queued"].includes(priorTask.status))) {
        return { status: "duplicate", taskId, worker, reason: "taskId already exists in this worker profile" };
      }
      await this.store.saveTask?.(worker, taskId, { status: "running", task: structuredClone(task), startedAt: new Date().toISOString() });
      await this.store.appendMemory(worker, { type: "task.started", taskId });
      const result = await specialist.execute(structuredClone(task), {
        taskId, worker: specialist.name, role: specialist.role, signal, memory, priorTask
      });
      if (signal?.aborted) throw new DOMException("Task aborted", "AbortError");

      let review = { status: "not_configured", approved: false };
      if (this.reviewer) {
        try {
          const verdict = await this.reviewer({
            task: structuredClone(task), result: structuredClone(result),
            taskId, worker: specialist.name, role: specialist.role, signal
          });
          review = {
            status: verdict?.approved === true ? "approved" : "rejected",
            approved: verdict?.approved === true,
            notes: typeof verdict?.notes === "string" ? verdict.notes.slice(0, 2000) : ""
          };
        } catch (error) {
          if (signal?.aborted) throw error;
          review = { status: "error", approved: false, notes: String(error?.message ?? error).slice(0, 500) };
        }
      }
      if (signal?.aborted) throw new DOMException("Task aborted", "AbortError");

      const status = review.approved ? "completed" : (review.status === "rejected" ? "rejected" : "needs_review");
      await this.store.saveTask?.(worker, taskId, {
        status, result: structuredClone(result), review, completedAt: new Date().toISOString()
      });
      await this.store.appendMemory(worker, { type: "task.result", taskId, status, review });
      return { status, taskId, worker, result, review };
    } catch (error) {
      const failure = { name: error?.name ?? "Error", message: error?.message ?? String(error) };
      // A lost lease is not a task failure: leave the durable profile recoverable.
      if (!signal?.aborted) {
        await this.store.saveTask?.(worker, taskId, { status: "failed", error: failure, completedAt: new Date().toISOString() });
        await this.store.appendMemory(worker, { type: "task.failed", taskId, error: failure });
      }
      return { status: "failed", taskId, worker, error: failure };
    } finally {
      this.#active.set(worker, this.#active.get(worker) - 1);
      this.#runningTaskIds.delete(taskKey);
    }
  }

  async delegateMany(assignments = []) {
    if (!Array.isArray(assignments)) throw new TypeError("assignments must be an array");
    return Promise.all(assignments.map((assignment) => this.delegate(assignment)));
  }
}
