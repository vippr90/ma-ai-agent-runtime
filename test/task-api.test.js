import test from "node:test";
import assert from "node:assert/strict";
import { normalizeTaskRequest, normalizeMemoryRequest, isAuthorized } from "../workers/ma-cloud-workspace/index.js";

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
  assert.equal(normalizeMemoryRequest({ content: "note", category: "bad\\ncategory" }).status, 400);
});
