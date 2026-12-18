import test from "node:test";
import assert from "node:assert/strict";
import worker from "../cloud/worker/src/index.js";

function fakeDb() {
  const writes = [];
  const credentials = [];
  return {
    writes, credentials,
    prepare(sql) {
      let values = [];
      return {
        bind(...args) { values = args; return this; },
        async run() {
          writes.push({ sql, values });
          if (sql.includes("INSERT INTO agent_credentials")) {
            credentials.push({ id: values[0], name: values[1], token_hash: values[2], scopes_json: values[3], created_at: values[4], expires_at: values[5], last_used_at: values[6], revoked_at: values[7] });
          }
          if (sql.includes("UPDATE agent_credentials SET revoked_at")) {
            const row = credentials.find(item => item.id === values[1]);
            if (row) row.revoked_at = values[0];
          }
          if (sql.includes("UPDATE agent_credentials SET last_used_at")) {
            const row = credentials.find(item => item.id === values[1]);
            if (row) row.last_used_at = values[0];
          }
          return { success: true };
        },
        async first() {
          if (sql.includes("FROM agent_credentials WHERE id")) return credentials.find(item => item.id === values[0]) || null;
          return null;
        },
        async all() {
          if (sql.includes("FROM agent_credentials")) return { results: credentials.map(({ token_hash, ...item }) => item) };
          return { results: [] };
        }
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

test("MA-MIN consults two native Cloudflare AI models concurrently without external API keys", async () => {
  const calls = [];
  const ai = {
    async run(model, input) {
      calls.push({ model, input });
      return { response: model.includes("gemma") ? "Gemma independent review" : "GLM primary analysis" };
    }
  };
  const db = fakeDb();
  const env = { MA_ADMIN_TOKEN: "admin-token", AI: ai, DB: db };
  const response = await worker.fetch(request("/api/ai/consult", "POST", { prompt: "hello" }), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.status, "complete");
  assert.equal(body.requested, 2);
  assert.equal(body.succeeded, 2);
  assert.deepEqual(body.responses.map(item => item.provider).sort(), ["cloudflare-ai", "cloudflare-ai-gemma"]);
  assert.deepEqual(calls.map(item => item.model).sort(), ["@cf/google/gemma-4-26b-a4b-it", "@cf/zai-org/glm-4.7-flash"]);
  assert.equal(calls.every(item => item.input.messages[1].content === "hello"), true);
  assert.equal(calls.every(item => item.input.max_tokens === 1024), true);
  assert.equal(db.writes.some(write => write.sql.includes("INSERT INTO ai_runs")), true);
});

test("MA-MIN does not mark native Cloudflare AI models ready when binding is absent", async () => {
  const env = { MA_ADMIN_TOKEN: "admin-token", DB: fakeDb() };
  const response = await worker.fetch(request("/api/ai/providers"), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(body.providers.map(item => item.id).sort(), ["cloudflare-ai", "cloudflare-ai-gemma"]);
  assert.equal(body.providers.every(item => item.status === "missing_credentials"), true);
});


test("Credential Manager creates scoped one-time tokens and never stores plaintext", async () => {
  const db = fakeDb();
  const env = { MA_ADMIN_TOKEN: "admin-token", DB: db };
  const response = await worker.fetch(request("/api/credentials", "POST", { name: "research-agent", scopes: ["ai:consult"], expiresInDays: 7 }), env);
  const body = await response.json();
  assert.equal(response.status, 201);
  assert.match(body.token, /^ma_live_[0-9a-f-]{36}\.[0-9a-f]{64}$/);
  assert.equal(body.credential.scopes[0], "ai:consult");
  assert.equal(db.credentials.length, 1);
  assert.notEqual(db.credentials[0].token_hash, body.token);
  assert.equal(JSON.stringify(db.credentials).includes(body.token), false);
});

test("Agent credential can call only its explicitly granted MA-MIN scope", async () => {
  const db = fakeDb();
  const env = { MA_ADMIN_TOKEN: "admin-token", DB: db, AI: { async run(model) { return { response: model }; } } };
  const created = await worker.fetch(request("/api/credentials", "POST", { name: "consult-only", scopes: ["ai:consult"] }), env);
  const { token } = await created.json();
  const agentRequest = (path, method = "GET", body) => new Request("https://ma.example" + path, {
    method, headers: { authorization: "Bearer " + token, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const consult = await worker.fetch(agentRequest("/api/agent/ai/consult", "POST", { prompt: "test" }), env);
  assert.equal(consult.status, 200);
  const providers = await worker.fetch(agentRequest("/api/ai/providers"), env);
  assert.equal(providers.status, 403);
  const adminOnly = await worker.fetch(agentRequest("/api/tasks"), env);
  assert.equal(adminOnly.status, 404);
});

test("Credential Manager revokes an issued agent token", async () => {
  const db = fakeDb();
  const env = { MA_ADMIN_TOKEN: "admin-token", DB: db };
  const created = await worker.fetch(request("/api/credentials", "POST", { name: "temporary", scopes: ["ai:consult"] }), env);
  const body = await created.json();
  const revoke = await worker.fetch(request("/api/credentials/" + body.credential.id, "DELETE"), env);
  assert.equal(revoke.status, 200);
  const agentRequest = new Request("https://ma.example/api/agent/ai/consult", {
    method: "POST", headers: { authorization: "Bearer " + body.token, "content-type": "application/json" }, body: JSON.stringify({ prompt: "test" })
  });
  const rejected = await worker.fetch(agentRequest, env);
  assert.equal(rejected.status, 401);
});
