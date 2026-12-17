import test from "node:test";
import assert from "node:assert/strict";
import worker, { normalizeTaskRequest, normalizeMemoryRequest, isAuthorized } from "../workers/ma-cloud-workspace/index.js";

test("accepts health_check with an explicit executor type", () => {
  const result = normalizeTaskRequest({ type: "health_check", title: "Check D1" });
  assert.deepEqual(result.value.payload, { type: "health_check" });
});

test("accepts github_search only with a valid query", () => {
  const result = normalizeTaskRequest({ type: "github_search", title: "Find agents", query: "cloudflare agents" });
  assert.deepEqual(result.value.payload, { type: "github_search", query: "cloudflare agents" });
});

test("rejects missing and unsupported task types", () => {
  assert.match(normalizeTaskRequest({ title: "No type" }).error, /Unsupported task type/);
  assert.match(normalizeTaskRequest({ type: "arbitrary_code", title: "Run code" }).error, /Unsupported task type/);
});

test("rejects malformed github_search payloads", () => {
  assert.match(normalizeTaskRequest({ type: "github_search", title: "Search", query: "x" }).error, /at least 3/);
  assert.match(normalizeTaskRequest({ type: "health_check", title: "Health", query: "unexpected" }).error, /does not accept/);
});

test("validates title, body shape and idempotency key", () => {
  assert.match(normalizeTaskRequest({ type: "health_check" }).error, /title/);
  assert.match(normalizeTaskRequest([]).error, /JSON object/);
  assert.match(normalizeTaskRequest({ type: "health_check", title: "OK", idempotency_key: "bad key" }).error, /idempotency_key/);
});

test("header idempotency key takes precedence and is normalized", () => {
  const result = normalizeTaskRequest(
    { type: "health_check", title: "OK", idempotency_key: "body-key-0001" },
    "header-key-0001"
  );
  assert.equal(result.value.idempotencyKey, "header-key-0001");
});

test("authorization requires a configured token and exact bearer value", () => {
  const token = "existing-configured-token";
  assert.equal(isAuthorized(new Request("https://example.test", { headers: { authorization: `Bearer ${token}` } }), token), true);
  assert.equal(isAuthorized(new Request("https://example.test", { headers: { authorization: `Bearer ${token}x` } }), token), false);
  assert.equal(isAuthorized(new Request("https://example.test", { headers: { authorization: `Bearer ${token}` } }), ""), false);
});


test("idempotency replay requires the exact same normalized request", async () => {
  const { matchesIdempotencyRequest } = await import("../workers/ma-cloud-workspace/index.js");
  const existing = {
    title: "Find agents",
    description: "Research",
    payload_json: JSON.stringify({ type: "github_search", query: "cloudflare agents" })
  };
  assert.equal(matchesIdempotencyRequest(existing, {
    title: "Find agents", description: "Research",
    payload: { query: "cloudflare agents", type: "github_search" }
  }), true);
  assert.equal(matchesIdempotencyRequest(existing, {
    title: "Find another thing", description: "Research",
    payload: { type: "github_search", query: "cloudflare agents" }
  }), false);
  assert.equal(matchesIdempotencyRequest(existing, {
    title: "Find agents", description: "Research",
    payload: { type: "github_search", query: "different query" }
  }), false);
  assert.equal(matchesIdempotencyRequest({ ...existing, payload_json: "not-json" }, {
    title: "Find agents", description: "Research",
    payload: { type: "github_search", query: "cloudflare agents" }
  }), false);
});


test("memory input rejects non-object, empty and oversized content", () => {
  assert.equal(normalizeMemoryRequest(null).status, 400);
  assert.equal(normalizeMemoryRequest([]).status, 400);
  assert.match(normalizeMemoryRequest({ content: "   " }).error, /required/);
  assert.match(normalizeMemoryRequest({ content: "x".repeat(10001) }).error, /10000/);
});

test("memory input validates category and applies safe defaults", () => {
  assert.deepEqual(normalizeMemoryRequest({ content: "  durable note  " }).value, {
    content: "durable note", category: "general"
  });
  assert.equal(normalizeMemoryRequest({ content: "note", category: 42 }).status, 400);
  assert.equal(normalizeMemoryRequest({ content: "note", category: "x".repeat(81) }).status, 400);
  assert.equal(normalizeMemoryRequest({ content: "note", category: "bad\ncategory" }).status, 400);
  assert.equal(normalizeMemoryRequest({ content: "note", category: "bad\tcategory" }).status, 400);
  assert.equal(normalizeMemoryRequest({ content: "note", category: "folder\\name" }).value.category, "folder\\name");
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
