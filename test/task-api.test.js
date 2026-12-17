import test from "node:test";
import assert from "node:assert/strict";
import worker, { normalizeMemoryRequest, isAuthorized } from "../workers/ma-cloud-workspace/index.js";

test("authorization requires a configured exact bearer token", () => {
  const token = "test-token";
  assert.equal(isAuthorized(new Request("https://ma.test", { headers: { authorization: "Bearer test-token" } }), token), true);
  assert.equal(isAuthorized(new Request("https://ma.test", { headers: { authorization: "Bearer test-tokenx" } }), token), false);
  assert.equal(isAuthorized(new Request("https://ma.test"), ""), false);
});

test("memory normalization rejects invalid input and applies safe defaults", () => {
  assert.equal(normalizeMemoryRequest(null).status, 400);
  assert.equal(normalizeMemoryRequest([]).status, 400);
  assert.match(normalizeMemoryRequest({ content: " " }).error, /required/);
  assert.match(normalizeMemoryRequest({ content: "x".repeat(10001) }).error, /10000/);
  assert.deepEqual(normalizeMemoryRequest({ content: " note " }).value, { content: "note", category: "general" });
  assert.equal(normalizeMemoryRequest({ content: "note", category: "bad" + String.fromCharCode(10) + "category" }).status, 400);
});

function createMemoryTestEnv() {
  const writes = [];
  const db = {
    prepare(sql) {
      return {
        values: [],
        bind(...values) { this.values = values; return this; },
        async run() { writes.push({ sql, values: this.values }); return { success: true }; },
        async all() { return { results: [] }; }
      };
    }
  };
  return { env: { DB: db, MA_ADMIN_TOKEN: "test-admin-token" }, writes };
}

test("memory API requires bearer authorization before database access", async () => {
  const { env, writes } = createMemoryTestEnv();
  const response = await worker.fetch(new Request("https://ma.test/api/memory", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: "private note" })
  }), env);
  assert.equal(response.status, 401);
  assert.equal(writes.length, 0);
});

test("memory API rejects invalid input without writing to D1", async () => {
  const { env, writes } = createMemoryTestEnv();
  const response = await worker.fetch(new Request("https://ma.test/api/memory", {
    method: "POST",
    headers: { authorization: "Bearer test-admin-token", "content-type": "application/json" },
    body: JSON.stringify({ content: "note", category: 7 })
  }), env);
  assert.equal(response.status, 400);
  assert.equal(writes.length, 0);
});

test("memory API stores validated content and records an audit event", async () => {
  const { env, writes } = createMemoryTestEnv();
  const response = await worker.fetch(new Request("https://ma.test/api/memory", {
    method: "POST",
    headers: { authorization: "Bearer test-admin-token", "content-type": "application/json" },
    body: JSON.stringify({ content: "  persistent fact  ", category: "project" })
  }), env);
  const payload = await response.json();
  assert.equal(response.status, 201);
  assert.equal(payload.memory.content, "persistent fact");
  assert.equal(payload.memory.category, "project");
  assert.equal(writes.length, 2);
  assert.match(writes[0].sql, /INSERT INTO memory/);
  assert.deepEqual(writes[0].values.slice(1, 3), ["project", "persistent fact"]);
  assert.match(writes[1].sql, /INSERT INTO events/);
  assert.equal(writes[1].values[1], "memory.saved");
});


test("workforce enqueue uses only D1 queue storage and does not require a model API key", async () => {
  const writes = [];
  const tasks = new Map();
  const db = {
    prepare(sql) {
      const statement = {
        sql, values: [],
        bind(...values) { this.values = values; return this; },
        async first() {
          if (sql.includes("FROM workforce_queue WHERE task_id=?")) return tasks.get(this.values[0]) ?? null;
          return null;
        },
        async run() {
          writes.push(sql);
          if (sql.includes("INSERT INTO workforce_queue")) {
            const [taskId, workerName, taskJson, priority, maxAttempts, createdAt, updatedAt] = this.values;
            tasks.set(taskId, {
              task_id: taskId, worker_id: workerName, task_json: taskJson, result_json: null,
              status: "queued", priority, attempt_count: 0, max_attempts: maxAttempts,
              lease_owner: null, lease_expires_at: null, last_error_json: null,
              created_at: createdAt, updated_at: updatedAt
            });
          }
          return { meta: { changes: 1 } };
        }
      };
      return statement;
    },
    async batch() { return []; }
  };
  const response = await worker.fetch(new Request("https://ma.test/api/workforce/tasks", {
    method: "POST",
    headers: {
      authorization: "Bearer test-admin-token",
      "content-type": "application/json"
    },
    body: JSON.stringify({ worker: "research", prompt: "Queue this for later" })
  }), {
    DB: db,
    MA_ADMIN_TOKEN: "test-admin-token",
    MA_WORKFORCE_ENABLED: "true"
  });
  const body = await response.json();
  assert.equal(response.status, 202);
  assert.equal(body.task.status, "queued");
  assert.ok(writes.some((sql) => sql.includes("INSERT INTO workforce_queue")));
  assert.ok(writes.some((sql) => sql.includes("INSERT INTO events")));
  assert.equal(writes.some((sql) => sql.includes("worker_profiles")), false);
});


test("authenticated Workforce cancellation endpoint persists cancellation without running a model", async () => {
  const writes = [];
  let cancelled = false;
  const db = {
    prepare(sql) {
      return {
        sql, values: [],
        bind(...values) { this.values = values; return this; },
        async first() {
          if (sql.includes("SELECT * FROM workforce_queue WHERE task_id=?")) {
            return {
              task_id: "task-cancel-api", worker_id: "research", task_json: '{"prompt":"test"}',
              result_json: null, status: cancelled ? "cancelled" : "running", priority: 0,
              attempt_count: 1, max_attempts: 3, lease_owner: null, lease_expires_at: null,
              last_error_json: null, created_at: "2026-12-18T00:00:00.000Z",
              updated_at: "2026-12-18T00:01:00.000Z"
            };
          }
          return null;
        },
        async run() { writes.push({ sql, values: this.values }); return { meta: { changes: 1 } }; }
      };
    },
    async batch(statements) {
      writes.push(...statements.map(statement => ({ sql: statement.sql, values: statement.values })));
      cancelled = true;
      return [{ meta: { changes: 1 } }, { meta: { changes: 1 } }];
    }
  };
  const response = await worker.fetch(new Request(
    "https://ma.test/api/workforce/tasks/task-cancel-api/cancel",
    { method: "POST", headers: { authorization: "Bearer test-admin-token" } }
  ), {
    DB: db, MA_ADMIN_TOKEN: "test-admin-token", MA_WORKFORCE_ENABLED: "true"
  });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(body.task, { taskId: "task-cancel-api", status: "cancelled" });
  assert.ok(writes.some(write => write.sql.includes("UPDATE workforce_queue SET status='cancelled'")));
  assert.ok(writes.some(write => write.sql.includes("INSERT INTO events")));
});
