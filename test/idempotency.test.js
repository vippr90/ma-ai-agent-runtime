import test from "node:test";
import assert from "node:assert/strict";
import { insertTaskOnce, readIdempotencyKey } from "../cloud/worker/src/idempotency.js";

function requestWithKey(value) {
  return { headers: { get: name => name.toLowerCase() === "idempotency-key" ? value : null } };
}

test("accepts absent idempotency key and validates supplied keys", () => {
  assert.deepEqual(readIdempotencyKey(requestWithKey(null)), { valid: true, key: null });
  assert.deepEqual(readIdempotencyKey(requestWithKey("request-123")), { valid: true, key: "request-123" });
  assert.equal(readIdempotencyKey(requestWithKey("short")).valid, false);
  assert.equal(readIdempotencyKey(requestWithKey("bad key value")).valid, false);
  assert.equal(readIdempotencyKey(requestWithKey("x".repeat(129))).valid, false);
});

function fakeDb({ changes, existing } = {}) {
  const calls = [];
  return {
    calls,
    DB: {
      prepare(sql) {
        return {
          bind(...values) {
            return {
              async run() { calls.push({ sql, values }); return { meta: { changes: changes ?? 1 } }; },
              async first() { calls.push({ sql, values }); return existing ?? null; }
            };
          }
        };
      }
    }
  };
}

const task = {
  id: "task-new", title: "Example", description: "desc", timestamp: "2026-12-31T12:00:00.000Z",
  idempotencyKey: "request-123", payloadJson: '{"title":"Example"}'
};

test("creates a task once with idempotency key and normalized payload", async () => {
  const env = fakeDb({ changes: 1 });
  const result = await insertTaskOnce(env, task);
  assert.deepEqual(result, { created: true });
  assert.match(env.calls[0].sql, /idempotency_key, payload_json/);
  assert.deepEqual(env.calls[0].values.slice(-2), ["request-123", '{"title":"Example"}']);
});

test("returns original task for a duplicate request with the same payload", async () => {
  const existing = { id: "task-original", title: "Example", description: "desc", status: "queued", payload_json: task.payloadJson };
  const env = fakeDb({ changes: 0, existing });
  const result = await insertTaskOnce(env, task);
  assert.equal(result.replayed, true);
  assert.equal(result.task.id, "task-original");
});

test("rejects reuse of an idempotency key for different work", async () => {
  const existing = { id: "task-original", payload_json: '{"title":"Different"}' };
  const env = fakeDb({ changes: 0, existing });
  const result = await insertTaskOnce(env, task);
  assert.equal(result.conflict, true);
});

test("fails closed if insert is ignored without a matching idempotency record", async () => {
  const env = fakeDb({ changes: 0, existing: null });
  await assert.rejects(() => insertTaskOnce(env, task), /TASK_INSERT_NOT_APPLIED/);
});
