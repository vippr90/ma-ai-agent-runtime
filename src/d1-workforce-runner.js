/**
 * One-claim background runner with renewable leases.
 * Invoke from a scheduled/queue-triggered Worker.
 */
export class D1WorkforceRunner {
  constructor({
    queue, workforce, owner, leaseMs = 240000,
    heartbeatIntervalMs = Math.max(250, Math.floor(leaseMs / 3)),
    recoverExpiredBeforeClaim = true
  } = {}) {
    if (!queue || typeof queue.leaseNext !== "function") throw new TypeError("durable queue is required");
    if (!workforce || typeof workforce.delegate !== "function") throw new TypeError("workforce is required");
    if (typeof owner !== "string" || !owner.trim()) throw new TypeError("runner owner is required");
    if (!Number.isInteger(leaseMs) || leaseMs < 1000 || leaseMs > 3600000) {
      throw new TypeError("leaseMs must be between 1000 and 3600000");
    }
    if (!Number.isInteger(heartbeatIntervalMs) || heartbeatIntervalMs < 1 || heartbeatIntervalMs >= leaseMs) {
      throw new TypeError("heartbeatIntervalMs must be positive and shorter than leaseMs");
    }
    if (typeof recoverExpiredBeforeClaim !== "boolean") throw new TypeError("recoverExpiredBeforeClaim must be a boolean");
    this.queue = queue;
    this.workforce = workforce;
    this.owner = owner.trim();
    this.leaseMs = leaseMs;
    this.heartbeatIntervalMs = heartbeatIntervalMs;
    this.recoverExpiredBeforeClaim = recoverExpiredBeforeClaim;
  }

  async runOne() {
    const item = await this.queue.leaseNext({
      owner: this.owner, leaseMs: this.leaseMs,
      recoverExpiredBeforeClaim: this.recoverExpiredBeforeClaim
    });
    if (!item) return { status: "idle" };

    const controller = new AbortController();
    let leaseError = null;
    let heartbeatPromise = null;
    let heartbeatBusy = false;
    let heartbeatTimer = null;
    const renew = async () => {
      if (heartbeatBusy || leaseError || typeof this.queue.heartbeat !== "function") return;
      heartbeatBusy = true;
      heartbeatPromise = Promise.resolve()
        .then(() => this.queue.heartbeat(item.taskId, this.owner, this.leaseMs))
        .catch((error) => {
          leaseError = error;
          controller.abort(error);
        })
        .finally(() => { heartbeatBusy = false; });
      await heartbeatPromise;
    };
    const stopHeartbeat = async () => {
      if (heartbeatTimer !== null) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      if (heartbeatPromise) await heartbeatPromise;
    };
    const leaseLost = () => ({
      status: "lease_lost",
      taskId: item.taskId,
      error: { message: String(leaseError?.message ?? leaseError ?? "Task lease was lost") }
    });

    const leaseOutcome = async () => {
      try {
        const latest = await this.queue.get?.(item.taskId);
        if (latest?.status === "cancelled") return { status: "cancelled", taskId: item.taskId };
      } catch {
        // If durable state cannot be read, retain the conservative lease-lost result.
      }
      return leaseLost();
    };

    if (typeof this.queue.heartbeat === "function") {
      heartbeatTimer = setInterval(() => { void renew(); }, this.heartbeatIntervalMs);
    }

    try {
      const outcome = await this.workforce.delegate({
        worker: item.worker,
        taskId: item.taskId,
        task: item.task,
        resume: item.attempts > 1,
        signal: controller.signal
      });
      await stopHeartbeat();
      if (leaseError) return await leaseOutcome();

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
      await stopHeartbeat();
      if (leaseError) return leaseLost();
      const queued = await this.queue.fail(item.taskId, this.owner, error);
      return { status: queued.status, taskId: item.taskId, error: { message: error?.message ?? String(error) } };
    } finally {
      await stopHeartbeat();
    }
  }
}
