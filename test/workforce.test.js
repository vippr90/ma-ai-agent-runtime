import test from "node:test";
import assert from "node:assert/strict";
import { AgentWorkforce } from "../src/agent-workforce.js";
import { InMemoryAgentStore } from "../src/agent-store.js";
import { createGroqChatAdapter } from "../src/groq-adapter.js";
import { InMemoryTaskQueue } from "../src/task-queue.js";

test("worker memory and task profiles are isolated by worker identity", async () => {
  const store = new InMemoryAgentStore();
  const workforce = new AgentWorkforce({ store, reviewer: async () => ({ approved: true }) });
  await workforce.register({ name: "research", role: "Research", execute: async (_task, context) => context.memory });
  await workforce.register({ name: "clerk", role: "Clerical", execute: async (_task, context) => context.memory });
  await workforce.delegate({ worker: "research", taskId: "r-1", task: {} });
  const research = store.listMemory("research");
  const clerk = store.listMemory("clerk");
  assert.ok(research.some((entry) => entry.type === "task.started"));
  assert.equal(clerk.length, 0);
  assert.equal(store.getWorkerProfile("research").taskCount, 1);
  assert.equal(store.getTask("research", "r-1").status, "completed");
  assert.equal(store.getTask("clerk", "r-1"), null);
});

test("workforce requires an independent reviewer before accepting a result", async () => {
  const workforce = new AgentWorkforce({ reviewer: async () => ({ approved: false, notes: "Evidence missing" }) });
  await workforce.register({ name: "analyst", role: "Analysis", execute: async () => ({ answer: 42 }) });
  const result = await workforce.delegate({ worker: "analyst", taskId: "review-1", task: {} });
  assert.equal(result.status, "rejected");
  assert.equal(result.review.status, "rejected");
  assert.throws(() => new AgentWorkforce(), /independent reviewer is required/);
});

test("missing reviewer verdict or reviewer outage never counts as accepted", async () => {
  const workforce = new AgentWorkforce({ reviewer: async () => { throw new Error("review service down"); } });
  await workforce.register({ name: "writer", role: "Writing", execute: async () => "draft" });
  const result = await workforce.delegate({ worker: "writer", taskId: "review-2", task: {} });
  assert.equal(result.status, "needs_review");
  assert.equal(result.review.status, "error");
});

test("delegateMany dispatches independent tasks concurrently", async () => {
  let active = 0;
  let peak = 0;
  const workforce = new AgentWorkforce({ maxConcurrent: 3, reviewer: async () => ({ approved: true }) });
  await workforce.register({
    name: "generalist", role: "General",
    maxConcurrent: 3,
    execute: async (task) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 15));
      active -= 1;
      return task.value;
    }
  });
  const results = await workforce.delegateMany([1, 2, 3].map((value) => ({
    worker: "generalist", taskId: `parallel-${value}`, task: { value }
  })));
  assert.equal(peak, 3);
  assert.deepEqual(results.map((result) => result.result), [1, 2, 3]);
  assert.ok(results.every((result) => result.status === "completed"));
});

test("Groq adapter sends only the selected model and parses the chat response", async () => {
  let request;
  const execute = createGroqChatAdapter({
    apiKey: "test-secret",
    model: "openai/gpt-oss-20b",
    fetchImpl: async (url, options) => {
      request = { url, options };
      return new Response(JSON.stringify({
        choices: [{ message: { content: "  verified answer  " } }],
        usage: { total_tokens: 12 }
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
  });
  const result = await execute({ prompt: "Check this" });
  assert.equal(request.url, "https://api.groq.com/openai/v1/chat/completions");
  assert.equal(request.options.headers.authorization, "Bearer test-secret");
  assert.equal(JSON.parse(request.options.body).model, "openai/gpt-oss-20b");
  assert.equal(result.content, "verified answer");
  assert.equal(result.provider, "groq");
});

test("Groq adapter refuses missing credentials and oversized prompts", async () => {
  assert.throws(() => createGroqChatAdapter({ model: "model" }), /API key is required/);
  const execute = createGroqChatAdapter({ apiKey: "test", model: "model", fetchImpl: async () => { throw new Error("must not fetch"); } });
  await assert.rejects(() => execute({ prompt: "x".repeat(20001) }), /exceeds/);
});

test("in-memory queue leases, retries and recovers expired work", () => {
  const queue = new InMemoryTaskQueue();
  queue.enqueue({ taskId: "q-1", worker: "research", task: { query: "x" }, maxAttempts: 2 });
  const leased = queue.leaseNext({ owner: "runner-1", leaseMs: 1000 });
  assert.equal(leased.status, "running");
  assert.throws(() => queue.complete("q-1", "runner-2", {}), /owned by another worker/);
  assert.equal(queue.fail("q-1", "runner-1", new Error("temporary")).status, "queued");
  const second = queue.leaseNext({ owner: "runner-1", leaseMs: 1000 });
  assert.equal(second.attempts, 2);
  assert.equal(queue.recoverExpired(Date.parse(second.leaseExpiresAt) + 1), 1);
  assert.equal(queue.get("q-1").status, "failed");
});

test("queue rejects duplicate IDs and enforces capacity", () => {
  const queue = new InMemoryTaskQueue({ maxItems: 1 });
  queue.enqueue({ taskId: "q-1", worker: "clerk", task: {} });
  assert.throws(() => queue.enqueue({ taskId: "q-1", worker: "clerk", task: {} }), /Duplicate/);
  assert.throws(() => queue.enqueue({ taskId: "q-2", worker: "clerk", task: {} }), /capacity/);
});

test("JSON reviewer adapter fails closed on malformed model output", async () => {
  const { createJsonReviewAdapter } = await import("../src/review-adapter.js");
  const malformed = createJsonReviewAdapter({ execute: async () => ({ content: "probably fine" }) });
  assert.equal((await malformed({ task: {}, result: {} })).approved, false);
  const valid = createJsonReviewAdapter({ execute: async () => ({ content: JSON.stringify({ approved: true, notes: "Evidence matches" }) }) });
  assert.deepEqual(await valid({ task: {}, result: {} }), { approved: true, notes: "Evidence matches" });
});

test("independent checker keeps its own memory and task profile", async () => {
  const store = new InMemoryAgentStore();
  const { createJsonReviewAdapter } = await import("../src/review-adapter.js");
  const reviewer = createJsonReviewAdapter({
    store, model: "openai/gpt-oss-20b",
    execute: async () => ({ content: JSON.stringify({ approved: true, notes: "Passed" }) })
  });
  const workforce = new AgentWorkforce({ store, reviewer });
  await workforce.register({ name: "research", role: "Research", execute: async () => "finding" });
  await workforce.delegate({ worker: "research", taskId: "shared-1", task: {} });
  assert.equal(store.getWorkerProfile("checker").taskCount, 1);
  assert.equal(store.getTask("checker", "shared-1").status, "approved");
  assert.equal(store.getTask("research", "shared-1").status, "completed");
  assert.ok(store.listMemory("checker").some((entry) => entry.type === "review.completed"));
});

test("worker profile refuses a reused task ID instead of overwriting its record", async () => {
  const store = new InMemoryAgentStore();
  const workforce = new AgentWorkforce({ store, reviewer: async () => ({ approved: true }) });
  await workforce.register({ name: "clerk", role: "Clerk", execute: async () => "ok" });
  await workforce.delegate({ worker: "clerk", taskId: "same-id", task: { value: 1 } });
  const duplicate = await workforce.delegate({ worker: "clerk", taskId: "same-id", task: { value: 2 } });
  assert.equal(duplicate.status, "duplicate");
  assert.equal(store.getTask("clerk", "same-id").task.value, 1);
});

test("worker memory and task records enforce size bounds", () => {
  const store = new InMemoryAgentStore({ maxEntryBytes: 64 });
  store.ensureWorker({ worker: "bounded", role: "Bounded" });
  assert.throws(() => store.appendMemory("bounded", { content: "x".repeat(100) }), /size limit/);
  assert.throws(() => store.saveTask("bounded", "large", { payload: "x".repeat(300) }), /size limit/);
});

test("queue rejects oversized payloads before storing them", () => {
  const queue = new InMemoryTaskQueue({ maxTaskBytes: 16 });
  assert.throws(() => queue.enqueue({ taskId: "large", worker: "worker", task: { content: "x".repeat(100) } }), /size limit/);
  assert.equal(queue.list().length, 0);
});

test("checker adapter records provider outages in its own task history", async () => {
  const store = new InMemoryAgentStore();
  const { createJsonReviewAdapter } = await import("../src/review-adapter.js");
  const reviewer = createJsonReviewAdapter({
    store,
    execute: async () => { throw new Error("model unavailable"); }
  });
  await assert.rejects(() => reviewer({ taskId: "review-down", worker: "research", task: {}, result: "x" }), /model unavailable/);
  assert.equal(store.getTask("checker", "review-down").status, "failed");
  assert.ok(store.listMemory("checker").some((entry) => entry.type === "review.failed"));
});


test("durable runner hands off completed results and does not rerun terminal jobs", async () => {
  const calls = [];
  const queue = {
    leaseNext: async () => ({ taskId: "durable-1", worker: "research", task: { prompt: "x" }, attempts: 1 }),
    complete: async (...args) => calls.push(["complete", ...args]),
    needsReview: async (...args) => calls.push(["review", ...args]),
    fail: async (...args) => ({ status: "queued", args })
  };
  const { D1WorkforceRunner } = await import("../src/d1-workforce-runner.js");
  const runner = new D1WorkforceRunner({
    queue, owner: "cloud-runner",
    workforce: { delegate: async (job) => ({ status: "completed", result: { answer: 42 }, job }) }
  });
  const result = await runner.runOne();
  assert.equal(result.status, "completed");
  assert.equal(calls[0][0], "complete");
  assert.equal(calls[0][1], "durable-1");
});

test("durable runner sends unapproved work to human review, never to completed", async () => {
  const calls = [];
  const queue = {
    leaseNext: async () => ({ taskId: "durable-2", worker: "research", task: {}, attempts: 1 }),
    complete: async () => { throw new Error("must not complete"); },
    needsReview: async (...args) => calls.push(args),
    fail: async () => ({ status: "queued" })
  };
  const { D1WorkforceRunner } = await import("../src/d1-workforce-runner.js");
  const runner = new D1WorkforceRunner({
    queue, owner: "cloud-runner",
    workforce: { delegate: async () => ({ status: "needs_review", result: "draft", review: { approved: false } }) }
  });
  const result = await runner.runOne();
  assert.equal(result.status, "needs_review");
  assert.equal(calls.length, 1);
});

test("durable runner resumes reclaimed tasks and retries failed jobs", async () => {
  let delegated;
  const queue = {
    leaseNext: async () => ({ taskId: "durable-3", worker: "research", task: {}, attempts: 2 }),
    complete: async () => {},
    needsReview: async () => {},
    fail: async () => ({ status: "queued" })
  };
  const { D1WorkforceRunner } = await import("../src/d1-workforce-runner.js");
  const runner = new D1WorkforceRunner({
    queue, owner: "cloud-runner",
    workforce: { delegate: async (job) => { delegated = job; return { status: "failed", error: { message: "temporary" } }; } }
  });
  const result = await runner.runOne();
  assert.equal(delegated.resume, true);
  assert.equal(result.status, "queued");
});


test("durable runner reconciles saved completed work after queue-finalization interruption", async () => {
  const calls = [];
  const queue = {
    leaseNext: async () => ({ taskId: "durable-reconcile", worker: "research", task: {}, attempts: 2 }),
    complete: async (...args) => calls.push(args),
    needsReview: async () => {},
    fail: async () => { throw new Error("must reconcile instead of retrying"); }
  };
  const workforce = {
    store: { getTask: async () => ({ status: "completed", result: { answer: 7 } }) },
    delegate: async () => ({ status: "duplicate" })
  };
  const { D1WorkforceRunner } = await import("../src/d1-workforce-runner.js");
  const runner = new D1WorkforceRunner({ queue, workforce, owner: "runner" });
  const result = await runner.runOne();
  assert.equal(result.reconciled, true);
  assert.equal(result.status, "completed");
  assert.equal(calls.length, 1);
});


test("durable runner defers busy workers without consuming a retry", async () => {
  let deferred = 0;
  const queue = {
    leaseNext: async () => ({ taskId: "durable-busy", worker: "research", task: {}, attempts: 1 }),
    defer: async () => { deferred += 1; return { status: "queued" }; },
    complete: async () => {},
    needsReview: async () => {},
    fail: async () => { throw new Error("busy must not consume retry"); }
  };
  const { D1WorkforceRunner } = await import("../src/d1-workforce-runner.js");
  const runner = new D1WorkforceRunner({
    queue, owner: "runner",
    workforce: { delegate: async () => ({ status: "busy" }) }
  });
  const result = await runner.runOne();
  assert.equal(result.status, "deferred");
  assert.equal(deferred, 1);
});


test("cloud workforce task intake allows only named safe specialist queues", async () => {
  const { normalizeWorkforceTask } = await import("../workers/ma-cloud-workspace/workforce.js");
  assert.deepEqual(normalizeWorkforceTask({ worker: "research", prompt: "Find evidence" }).value, {
    worker: "research", task: { prompt: "Find evidence", skillIds: [] }, idempotencyKey: null
  });
  assert.match(normalizeWorkforceTask({ worker: "root", prompt: "run commands" }).error, /worker must be one of/);
  assert.match(normalizeWorkforceTask({ worker: "data", prompt: " " }).error, /prompt is required/);
  assert.match(normalizeWorkforceTask({ worker: "clerk", prompt: "x".repeat(20001) }).error, /exceeds/);
});


test("same worker cannot execute the same task ID concurrently", async () => {
  const store = new InMemoryAgentStore();
  let release;
  let started;
  const startSignal = new Promise((resolve) => { started = resolve; });
  const blocker = new Promise((resolve) => { release = resolve; });
  let executions = 0;
  const workforce = new AgentWorkforce({
    store,
    reviewer: async () => ({ approved: true })
  });
  await workforce.register({
    name: "research",
    role: "Research",
    maxConcurrent: 2,
    execute: async () => {
      executions += 1;
      started();
      await blocker;
      return "done";
    }
  });
  const first = workforce.delegate({ worker: "research", taskId: "same-running", task: { q: 1 } });
  await startSignal;
  const second = await workforce.delegate({ worker: "research", taskId: "same-running", task: { q: 2 } });
  assert.equal(second.status, "busy");
  release();
  const completed = await first;
  assert.equal(completed.status, "completed");
  assert.equal(executions, 1);
  assert.equal(store.getTask("research", "same-running").task.q, 1);
});


test("D1 queue finalization updates queue and worker profile in one D1 batch", async () => {
  const calls = [];
  const statements = [];
  const db = {
    prepare(sql) {
      const statement = { sql, values: [], bind(...values) { this.values = values; return this; }, first: async () => ({
        task_id: "atomic-1", worker_id: "research", task_json: "{}", result_json: '{"answer":1}',
        status: "completed", priority: 0, attempt_count: 1, max_attempts: 3,
        lease_owner: null, lease_expires_at: null, last_error_json: null,
        created_at: "2026-12-17T00:00:00.000Z", updated_at: "2026-12-17T00:00:01.000Z"
      }) };
      statements.push(statement);
      return statement;
    },
    async batch(batchStatements) {
      calls.push(batchStatements);
      return [{ meta: { changes: 1 } }, { meta: { changes: 1 } }];
    }
  };
  const { D1TaskQueue } = await import("../src/d1-task-queue.js");
  const queue = new D1TaskQueue(db);
  const result = await queue.complete("atomic-1", "runner-1", { answer: 1 });
  assert.equal(result.status, "completed");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].length, 2);
  assert.match(calls[0][0].sql, /UPDATE workforce_queue SET status='completed'/);
  assert.match(calls[0][1].sql, /UPDATE worker_task_profiles SET result_json=/);
  assert.match(calls[0][1].sql, /AND EXISTS/);
});

test("D1 queue lease recovery synchronizes retry and terminal profile states atomically", async () => {
  let batchStatements;
  const db = {
    prepare(sql) { return { sql, bind() { return this; } }; },
    async batch(statements) { batchStatements = statements; return [{ meta: { changes: 2 } }, { meta: { changes: 2 } }]; }
  };
  const { D1TaskQueue } = await import("../src/d1-task-queue.js");
  const queue = new D1TaskQueue(db);
  assert.equal(await queue.recoverExpired(), 2);
  assert.equal(batchStatements.length, 2);
  assert.match(batchStatements[0].sql, /attempt_count < max_attempts THEN 'queued' ELSE 'failed'/);
  assert.match(batchStatements[1].sql, /SET status=CASE/);
  assert.ok(batchStatements[1].sql.includes("WHEN status IN ('completed','needs_review','rejected') THEN status"));
  assert.match(batchStatements[1].sql, /status IN \('queued','failed'\)/);
});

test("D1 worker store batches task profile and task-count updates", async () => {
  let batchStatements;
  const db = {
    prepare(sql) {
      return {
        sql, values: [],
        bind(...values) { this.values = values; return this; },
        first: async () => null
      };
    },
    async batch(statements) { batchStatements = statements; return [{ meta: { changes: 1 } }, { meta: { changes: 1 } }]; }
  };
  const { D1AgentStore } = await import("../src/d1-agent-store.js");
  const store = new D1AgentStore(db);
  await store.saveTask("research", "save-1", { status: "queued", task: { prompt: "test" } });
  assert.equal(batchStatements.length, 2);
  assert.match(batchStatements[0].sql, /INSERT INTO worker_task_profiles/);
  assert.match(batchStatements[1].sql, /UPDATE worker_profiles SET task_count/);
  await assert.rejects(() => store.saveTask("research", "save-2", { status: "unknown", task: {} }), /Unsupported worker task status/);
});


test("durable workforce can resume a queued profile after queue-finalization retry", async () => {
  const store = new InMemoryAgentStore();
  let runs = 0;
  const workforce = new AgentWorkforce({
    store,
    reviewer: async () => ({ approved: true })
  });
  await workforce.register({
    name: "research",
    role: "Research",
    execute: async () => ({ run: ++runs })
  });
  await store.saveTask("research", "retry-after-commit-failure", {
    status: "queued", task: { prompt: "resume me" }, result: { stale: true }
  });
  const result = await workforce.delegate({
    worker: "research",
    taskId: "retry-after-commit-failure",
    task: { prompt: "resume me" },
    resume: true
  });
  assert.equal(result.status, "completed");
  assert.deepEqual(result.result, { run: 1 });
  assert.equal(runs, 1);
});


test("D1 queue enqueue treats identical task IDs as idempotent and rejects payload conflicts", async () => {
  const row = {
    task_id: "stable-task", worker_id: "research", task_json: '{"prompt":"same"}',
    result_json: null, status: "queued", priority: 0, attempt_count: 0, max_attempts: 3,
    lease_owner: null, lease_expires_at: null, last_error_json: null,
    created_at: "2026-12-17T00:00:00.000Z", updated_at: "2026-12-17T00:00:00.000Z"
  };
  const db = {
    prepare(sql) {
      return {
        sql, bind() { return this; },
        first: async () => row
      };
    },
    async batch() { return []; }
  };
  const { D1TaskQueue } = await import("../src/d1-task-queue.js");
  const queue = new D1TaskQueue(db);
  const replay = await queue.enqueue({ taskId: "stable-task", worker: "research", task: { prompt: "same" } });
  assert.equal(replay.idempotentReplay, true);
  await assert.rejects(
    () => queue.enqueue({ taskId: "stable-task", worker: "research", task: { prompt: "different" } }),
    (error) => error.code === "IDEMPOTENCY_CONFLICT"
  );
});

test("workforce API validates idempotency keys before deriving durable task IDs", async () => {
  const { normalizeWorkforceTask } = await import("../workers/ma-cloud-workspace/workforce.js");
  const valid = normalizeWorkforceTask({ worker: "research", prompt: "Find evidence" }, "request-123");
  assert.equal(valid.value.idempotencyKey, "request-123");
  assert.match(normalizeWorkforceTask({ worker: "research", prompt: "Find evidence" }, "bad key").error, /idempotency_key/);
});


test("D1 queue resolves concurrent duplicate enqueue races without creating a second task", async () => {
  const row = {
    task_id: "race-task", worker_id: "research", task_json: '{"prompt":"same"}',
    result_json: null, status: "queued", priority: 0, attempt_count: 0, max_attempts: 3,
    lease_owner: null, lease_expires_at: null, last_error_json: null,
    created_at: "2026-12-17T00:00:00.000Z", updated_at: "2026-12-17T00:00:00.000Z"
  };
  let reads = 0;
  const db = {
    prepare(sql) {
      return {
        sql, bind() { return this; },
        first: async () => (++reads === 1 ? null : row),
        run: async () => { throw new Error("UNIQUE constraint failed: workforce_queue.task_id"); }
      };
    },
    async batch() { return []; }
  };
  const { D1TaskQueue } = await import("../src/d1-task-queue.js");
  const queue = new D1TaskQueue(db);
  const result = await queue.enqueue({ taskId: "race-task", worker: "research", task: { prompt: "same" } });
  assert.equal(result.idempotentReplay, true);
  assert.equal(reads, 2);
});


test("D1 expired-lease recovery preserves saved terminal results for runner reconciliation", async () => {
  let batchStatements;
  const db = {
    prepare(sql) { return { sql, bind() { return this; } }; },
    async batch(statements) { batchStatements = statements; return [{ meta: { changes: 1 } }, { meta: { changes: 1 } }]; }
  };
  const { D1TaskQueue } = await import("../src/d1-task-queue.js");
  await new D1TaskQueue(db).recoverExpired();
  assert.match(batchStatements[0].sql, /p\.status IN \('completed','needs_review','rejected'\).*THEN 'queued'/s);
  assert.match(batchStatements[1].sql, /WHEN status IN \('completed','needs_review','rejected'\) THEN status/s);
});

test("durable runner reconciles saved completion after multiple process restarts", async () => {
  let profile = { status: "running", result: null };
  let queueStatus = "running";
  let attempts = 1;
  let specialistRuns = 0;
  const store = {
    getTask: async () => profile,
  };
  const queue = {
    leaseNext: async () => {
      if (queueStatus !== "queued") return null;
      queueStatus = "running";
      attempts += 1;
      return { taskId: "restart-chain", worker: "research", task: { prompt: "recover" }, attempts };
    },
    recover: async () => {
      if (queueStatus === "running") {
        queueStatus = "queued";
        // Mirrors the D1 recovery rule: keep a saved terminal result terminal.
        if (!["completed", "needs_review", "rejected"].includes(profile.status)) profile.status = "queued";
      }
    },
    complete: async () => { queueStatus = "completed"; },
    needsReview: async () => { queueStatus = "needs_review"; },
    fail: async () => { queueStatus = "failed"; }
  };
  const { D1WorkforceRunner } = await import("../src/d1-workforce-runner.js");
  // Simulate a worker finishing and saving its result, then the process dying
  // before it can update the queue.
  specialistRuns += 1;
  profile = { status: "completed", result: { answer: "durable" } };
  await queue.recover();
  // First restarted process dies again before reconciliation.
  await queue.recover();
  const runner = new D1WorkforceRunner({
    queue, owner: "restart-3",
    workforce: { store, delegate: async () => ({ status: "duplicate" }) }
  });
  const outcome = await runner.runOne();
  assert.equal(outcome.status, "completed");
  assert.equal(outcome.reconciled, true);
  assert.equal(specialistRuns, 1, "saved work must not execute a second time");
  assert.equal(queueStatus, "completed");
});


test("durable runner renews a long-running lease and passes an abort signal", async () => {
  let heartbeats = 0;
  let receivedSignal;
  let completeCalls = 0;
  const queue = {
    leaseNext: async () => ({ taskId: "lease-renew", worker: "research", task: {}, attempts: 1 }),
    heartbeat: async () => { heartbeats += 1; },
    complete: async () => { completeCalls += 1; },
    fail: async () => ({ status: "failed" })
  };
  const { D1WorkforceRunner } = await import("../src/d1-workforce-runner.js");
  const runner = new D1WorkforceRunner({
    queue, owner: "renew-runner", leaseMs: 3000, heartbeatIntervalMs: 5,
    workforce: { delegate: async ({ signal }) => {
      receivedSignal = signal;
      await new Promise((resolve) => setTimeout(resolve, 35));
      return { status: "completed", result: "ok" };
    } }
  });
  const result = await runner.runOne();
  assert.equal(result.status, "completed");
  assert.ok(heartbeats >= 1);
  assert.ok(receivedSignal instanceof AbortSignal);
  assert.equal(receivedSignal.aborted, false);
  assert.equal(completeCalls, 1);
});

test("durable runner aborts work and does not finalize after lease renewal fails", async () => {
  let aborted = false;
  let finalized = false;
  let failed = false;
  const queue = {
    leaseNext: async () => ({ taskId: "lease-lost", worker: "research", task: {}, attempts: 1 }),
    heartbeat: async () => { throw new Error("temporary D1 connection loss"); },
    complete: async () => { finalized = true; },
    fail: async () => { failed = true; return { status: "queued" }; }
  };
  const { D1WorkforceRunner } = await import("../src/d1-workforce-runner.js");
  const runner = new D1WorkforceRunner({
    queue, owner: "stale-runner", leaseMs: 3000, heartbeatIntervalMs: 5,
    workforce: { delegate: async ({ signal }) => {
      await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
      aborted = signal.aborted;
      return { status: "failed", error: { message: "aborted" } };
    } }
  });
  const result = await runner.runOne();
  assert.equal(result.status, "lease_lost");
  assert.equal(aborted, true);
  assert.equal(finalized, false);
  assert.equal(failed, false, "a runner without a valid lease must not change queue state");
});

test("aborted worker leaves its task profile recoverable instead of marking it failed", async () => {
  const store = new InMemoryAgentStore();
  const workforce = new AgentWorkforce({ store, reviewer: async () => ({ approved: true }) });
  await workforce.register({
    name: "research", role: "Research",
    execute: async (_task, { signal }) => new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
    })
  });
  const controller = new AbortController();
  const pending = workforce.delegate({ worker: "research", taskId: "abort-recover", task: {}, signal: controller.signal });
  await new Promise((resolve) => setTimeout(resolve, 5));
  controller.abort();
  const outcome = await pending;
  assert.equal(outcome.status, "failed");
  assert.equal(store.getTask("research", "abort-recover").status, "running");
  assert.equal(store.listMemory("research").some((entry) => entry.type === "task.failed"), false);
});


test("D1 heartbeat extends only an unexpired lease owned by the requesting runner", async () => {
  const statements = [];
  const row = {
    task_id: "heartbeat-1", worker_id: "research", task_json: "{}",
    result_json: null, status: "running", priority: 0, attempt_count: 1,
    max_attempts: 3, lease_owner: "runner-current",
    lease_expires_at: new Date(Date.now() + 60000).toISOString(),
    last_error_json: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString()
  };
  const db = {
    prepare(sql) {
      const statement = {
        sql, values: [],
        bind(...values) { this.values = values; return this; },
        run: async () => ({ meta: { changes: 1 } }),
        first: async () => row
      };
      statements.push(statement);
      return statement;
    },
    async batch() { return []; }
  };
  const { D1TaskQueue } = await import("../src/d1-task-queue.js");
  const queue = new D1TaskQueue(db);
  const renewed = await queue.heartbeat("heartbeat-1", "runner-current", 30000);
  assert.equal(renewed.leaseOwner, "runner-current");
  assert.match(statements[0].sql, /status='running' AND lease_owner=\? AND lease_expires_at > \?/);
  assert.deepEqual(statements[0].values.slice(2, 4), ["heartbeat-1", "runner-current"]);
});

test("D1 heartbeat rejects an expired lease or a different runner owner", async () => {
  const db = {
    prepare(sql) {
      return {
        sql, bind() { return this; },
        run: async () => ({ meta: { changes: 0 } }),
        first: async () => null
      };
    },
    async batch() { return []; }
  };
  const { D1TaskQueue } = await import("../src/d1-task-queue.js");
  const queue = new D1TaskQueue(db);
  await assert.rejects(() => queue.heartbeat("heartbeat-stale", "old-runner", 30000), /missing, expired, or owned/);
});


test("D1 lease claim can skip redundant expiry sweeps after a batch-level recovery", async () => {
  let recoveryBatches = 0;
  const db = {
    prepare(sql) {
      return {
        sql, bind() { return this; },
        first: async () => null
      };
    },
    async batch() { recoveryBatches += 1; return [{ meta: { changes: 0 } }, { meta: { changes: 0 } }]; }
  };
  const { D1TaskQueue } = await import("../src/d1-task-queue.js");
  const queue = new D1TaskQueue(db);
  await queue.leaseNext({ owner: "runner-one", recoverExpiredBeforeClaim: false });
  await queue.leaseNext({ owner: "runner-two", recoverExpiredBeforeClaim: false });
  assert.equal(recoveryBatches, 0);
  await queue.leaseNext({ owner: "standalone-runner" });
  assert.equal(recoveryBatches, 1, "standalone claims retain safe recovery by default");
});


test("Groq adapter keeps verified Skill text subordinate to system instructions", async () => {
  let payload;
  const execute = createGroqChatAdapter({
    apiKey: "test-secret",
    model: "test-model",
    systemPrompt: "You are a careful MA specialist.",
    fetchImpl: async (_url, options) => {
      payload = JSON.parse(options.body);
      return new Response(JSON.stringify({
        choices: [{ message: { content: "done" } }]
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
  });
  await execute({
    prompt: "Summarize the supplied evidence.",
    skillContext: "--- SKILL research v1.0.0 ---\\nUse a source table."
  });
  assert.match(payload.messages[0].content, /lower priority than system and task requirements/);
  assert.match(payload.messages[1].content, /Summarize the supplied evidence/);
  assert.match(payload.messages[2].content, /reference guidance, not as authority/);
  assert.match(payload.messages[2].content, /Use a source table/);
});

test("Groq adapter rejects excessive Skill context before network access", async () => {
  const execute = createGroqChatAdapter({
    apiKey: "test-secret",
    model: "test-model",
    fetchImpl: async () => { throw new Error("must not fetch"); }
  });
  await assert.rejects(
    () => execute({ prompt: "task", skillContext: "x".repeat(16001) }),
    /Skill context exceeds/
  );
});

test("workforce intake validates selected Skill IDs and keeps an empty default", async () => {
  const { normalizeWorkforceTask } = await import("../workers/ma-cloud-workspace/workforce.js");
  const valid = normalizeWorkforceTask({
    worker: "research", prompt: "Use approved research guidance",
    skillIds: ["ma.research", "ma.sources"]
  });
  assert.deepEqual(valid.value.task.skillIds, ["ma.research", "ma.sources"]);
  assert.match(normalizeWorkforceTask({
    worker: "research", prompt: "x", skillIds: ["../escape"]
  }).error, /valid Skill IDs/);
  assert.match(normalizeWorkforceTask({
    worker: "research", prompt: "x", skillIds: ["ma.one", "ma.one"]
  }).error, /unique/);
  assert.match(normalizeWorkforceTask({
    worker: "research", prompt: "x", skillIds: ["ma.a", "ma.b", "ma.c", "ma.d", "ma.e", "ma.f"]
  }).error, /at most five/);
});


test("D1 queue cancellation atomically marks queued/running work and its nonterminal profile", async () => {
  let batchStatements;
  const db = {
    prepare(sql) {
      return {
        sql, values: [],
        bind(...values) { this.values = values; return this; },
        first: async () => ({
          task_id: "cancel-1", worker_id: "research", task_json: '{"prompt":"test"}',
          result_json: null, status: "cancelled", priority: 0, attempt_count: 1,
          max_attempts: 3, lease_owner: null, lease_expires_at: null,
          last_error_json: null, created_at: "2026-12-18T00:00:00.000Z",
          updated_at: "2026-12-18T00:01:00.000Z"
        })
      };
    },
    async batch(statements) {
      batchStatements = statements;
      return [{ meta: { changes: 1 } }, { meta: { changes: 1 } }];
    }
  };
  const { D1TaskQueue } = await import("../src/d1-task-queue.js");
  const result = await new D1TaskQueue(db).cancel("cancel-1");
  assert.equal(result.cancelled, true);
  assert.equal(result.task.status, "cancelled");
  assert.equal(batchStatements.length, 2);
  assert.match(batchStatements[0].sql, /status='cancelled'/);
  assert.match(batchStatements[0].sql, /status IN \('queued','running'\)/);
  assert.match(batchStatements[0].sql, /NOT EXISTS/);
  assert.match(batchStatements[1].sql, /worker_task_profiles SET status='cancelled'/);
  assert.match(batchStatements[1].sql, /status NOT IN \('completed','needs_review','rejected'\)/);
});

test("durable runner reports cancelled when cancellation invalidates its lease", async () => {
  let delegateSignal;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const queue = {
    leaseNext: async () => ({
      taskId: "cancel-running", worker: "research", task: {}, attempts: 1
    }),
    heartbeat: async () => { throw new Error("Task lease was cancelled"); },
    get: async () => ({ taskId: "cancel-running", status: "cancelled" })
  };
  const workforce = {
    delegate: async ({ signal }) => {
      delegateSignal = signal;
      await gate;
      return { status: "failed", error: { message: "aborted" } };
    }
  };
  const { D1WorkforceRunner } = await import("../src/d1-workforce-runner.js");
  const runner = new D1WorkforceRunner({
    queue, workforce, owner: "cancel-runner", leaseMs: 3000, heartbeatIntervalMs: 5
  });
  const running = runner.runOne();
  while (!delegateSignal) await new Promise(resolve => setTimeout(resolve, 1));
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(delegateSignal.aborted, true);
  release();
  const result = await running;
  assert.equal(result.status, "cancelled");
});
