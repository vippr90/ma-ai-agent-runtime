import test from "node:test";
import assert from "node:assert/strict";
import worker from "../cloud/worker/src/index.js";

function fakeDb() {
  const writes = [];
  return {
    writes,
    prepare(sql) {
      let values = [];
      return {
        bind(...args) { values = args; return this; },
        async run() { writes.push({ sql, values }); return { success: true }; },
        async first() { return null; },
        async all() { return { results: [] }; }
      };
    }
  };
}
function request(path, method = "GET", body, token = "admin-token") {
  return new Request(`https://ma.example${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
}

test("MA-MIN provider registry never exposes credentials", async () => {
  const env = { MA_ADMIN_TOKEN: "admin-token", MA_MIN_PROVIDER_CONFIG: JSON.stringify([{ id: "openai", model: "gpt-test" }]), OPENAI_API_KEY: "must-not-leak", DB: fakeDb() };
  const response = await worker.fetch(request("/api/ai/providers"), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.providers[0].status, "ready");
  assert.equal(JSON.stringify(body).includes("must-not-leak"), false);
});

test("MA-MIN rejects unauthenticated calls", async () => {
  const env = { MA_ADMIN_TOKEN: "admin-token", DB: fakeDb() };
  const response = await worker.fetch(request("/api/ai/providers", "GET", undefined, "wrong"), env);
  assert.equal(response.status, 401);
});

test("MA-MIN rejects arbitrary provider identifiers and unsupported config", async () => {
  const env = { MA_ADMIN_TOKEN: "admin-token", MA_MIN_PROVIDER_CONFIG: JSON.stringify([{ id: "attacker-url", model: "x" }]), DB: fakeDb() };
  const response = await worker.fetch(request("/api/ai/providers"), env);
  assert.equal(response.status, 500);
});

test("MA-MIN runs real adapter flow, persists run metadata and isolates provider credentials", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    assert.equal(url, "https://api.openai.com/v1/chat/completions");
    assert.equal(options.headers.authorization, "Bearer test-secret");
    return new Response(JSON.stringify({ choices: [{ message: { content: "provider answer" } }] }), { status: 200 });
  };
  try {
    const db = fakeDb();
    const env = { MA_ADMIN_TOKEN: "admin-token", MA_MIN_PROVIDER_CONFIG: JSON.stringify([{ id: "openai", model: "gpt-test" }]), OPENAI_API_KEY: "test-secret", DB: db };
    const response = await worker.fetch(request("/api/ai/consult", "POST", { prompt: "hello" }), env);
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.status, "complete");
    assert.equal(body.responses[0].text, "provider answer");
    assert.equal(db.writes.some(write => write.sql.includes("INSERT INTO ai_runs")), true);
    assert.equal(JSON.stringify(body).includes("test-secret"), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("MA-MIN uses native Cloudflare Workers AI without an external API key", async () => {
  const calls = [];
  const ai = {
    async run(model, input) {
      calls.push({ model, input });
      return { response: "Cloudflare free-tier answer" };
    }
  };
  const db = fakeDb();
  const env = { MA_ADMIN_TOKEN: "admin-token", AI: ai, DB: db };
  const response = await worker.fetch(request("/api/ai/consult", "POST", { prompt: "hello" }), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.status, "complete");
  assert.equal(body.responses[0].provider, "cloudflare-ai");
  assert.equal(body.responses[0].text, "Cloudflare free-tier answer");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].model, "@cf/zai-org/glm-4.7-flash");
  assert.equal(calls[0].input.messages[1].content, "hello");
  assert.equal(db.writes.some(write => write.sql.includes("INSERT INTO ai_runs")), true);
});

test("MA-MIN does not mark native Cloudflare AI ready when binding is absent", async () => {
  const env = { MA_ADMIN_TOKEN: "admin-token", DB: fakeDb() };
  const response = await worker.fetch(request("/api/ai/providers"), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.providers[0].id, "cloudflare-ai");
  assert.equal(body.providers[0].status, "missing_credentials");
});
