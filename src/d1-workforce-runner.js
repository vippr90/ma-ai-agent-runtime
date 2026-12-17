/**
 * One-claim background runner. Invoke from a scheduled/queue-triggered Worker.
 * The Worker must construct its own model adapters from secret bindings at runtime.
 */
export class D1WorkforceRunner {
  constructor({ queue, workforce, owner, leaseMs = 240000 } = {}) {
    if (!queue || typeof queue.leaseNext !== "function") throw new TypeError("durable queue is required");
    if (!workforce || typeof workforce.delegate !== "function") throw new TypeError("workforce is required");
    if (typeof owner !== "string" || !owner.trim()) throw new TypeError("runner owner is required");
    this.queue = queue;
    this.workforce = workforce;
    this.owner = owner;
    this.leaseMs = leaseMs;
  }

  async runOne() {
    const item = await this.queue.leaseNext({ owner: this.owner, leaseMs: this.leaseMs });
    if (!item) return { status: "idle" };
    try {
      const outcome = await this.workforce.delegate({
        worker: item.worker,
        taskId: item.taskId,
        task: item.task,
        resume: item.attempts > 1
      });
      if (outcome.status === "duplicate") {
        const saved = await this.workforce.store?.getTask?.(item.worker, item.taskId);
        if (saved?.status === "completed") {
          await this.queue.complete(item.taskId, this.owner, saved);
          return { status: "completed", taskId: item.taskId, reconciled: true, outcome: saved };
        }
        if (["needs_review", "rejected"].includes(saved?.status)) {
          await this.queue.needsReview(item.taskId, this.owner, saved.result ?? null, saved.review ?? { status: saved.status });
          return { status: "needs_review", taskId: item.taskId, reconciled: true, outcome: saved };
        }
      }
      if (outcome.status === "busy") {
        const deferred = await this.queue.defer(item.taskId, this.owner);
        return { status: "deferred", taskId: item.taskId, queueStatus: deferred.status };
      }
      if (outcome.status === "completed") {
        await this.queue.complete(item.taskId, this.owner, outcome);
        return { status: "completed", taskId: item.taskId, outcome };
      }
      if (outcome.status === "needs_review" || outcome.status === "rejected") {
        await this.queue.needsReview(item.taskId, this.owner, outcome.result ?? null, outcome.review ?? {
          status: outcome.status, notes: outcome.error?.message ?? ""
        });
        return { status: "needs_review", taskId: item.taskId, outcome };
      }
      if (outcome.status === "failed") {
        const queued = await this.queue.fail(item.taskId, this.owner, new Error(outcome.error?.message ?? "Worker failed"));
        return { status: queued.status, taskId: item.taskId, outcome };
      }
      const queued = await this.queue.fail(item.taskId, this.owner, new Error(`Worker did not complete task: ${outcome.status}`));
      return { status: queued.status, taskId: item.taskId, outcome };
    } catch (error) {
      const queued = await this.queue.fail(item.taskId, this.owner, error);
      return { status: queued.status, taskId: item.taskId, error: { message: error?.message ?? String(error) } };
    }
  }
}
