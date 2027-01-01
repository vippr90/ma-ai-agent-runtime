async function registerAgent(env, name = "test-agent", role = "worker", dailyLimit) {
  const response = await worker.fetch(request("/api/agents", "POST", { name, role, ...(dailyLimit ? { dailyLimit } : {}) }), env);
  assert.equal(response.status, 201);
  return (await response.json()).agent;
}
import test from "node:test";
import assert from "node:assert/strict";
import worker, { buildMemoryContext, rankMemoryAssociations } from "../cloud/worker/src/index.js";

function fakeDb() {
  const writes = [], credentials = [], agents = [], securityEvents = [], usage = new Map(), memory = [];
  const skillRegistry = [
    { id: "memory.recall", version: "1.0.0", manifest_hash: "ce36f5366c99ca154a5190cf39b3552a6dc009d21157272c03368da4e22780d5", status: "approved" },
    { id: "system.clock-check", version: "1.0.0", manifest_hash: "e9e43298d5048ac31278f836f13873d3c64d1990a6afceed137a9229669b403a", status: "approved" },
    { id: "context.snapshot", version: "1.0.0", manifest_hash: "1712e5d134dc215f25be6eb05fc7e077ea2056fa2860ab4f18be868a42f851d7", status: "approved" }
  ];
  return {
    writes, credentials, agents, securityEvents, usage, skillRegistry, memory,
    prepare(sql) {
      let values = [];
      return {
        bind(...args) { values = args; return this; },
        async run() {
          writes.push({ sql, values });
          if (sql.includes("INSERT INTO skill_registry")) skillRegistry.push({ id: values[0], version: values[1], title: values[2], description: values[3], roles_json: values[4], source_url: values[5], license: values[6], manifest_json: values[7], manifest_hash: values[8], status: "pending", submitted_by: values[9], created_at: values[10] });
          if (sql.includes("UPDATE skill_registry SET status")) {
            const row = skillRegistry.find(item => item.id === values[4] && item.version === values[5]);
            if (row) { row.status = values[0]; row.reviewed_by = values[1]; row.review_reason = values[2]; row.reviewed_at = values[3]; }
          }
          if (sql.includes("INSERT INTO memory")) memory.push({ id: values[0], category: values[1], content: values[2], created_at: values[3] });
          if (sql.includes("INSERT INTO agents")) agents.push({ id: values[0], name: values[1], role: values[2], status: "active", daily_limit: values[3], created_at: values[4], updated_at: values[5], suspension_reason: null });
          if (sql.includes("INSERT INTO agent_credentials")) credentials.push({ id: values[0], agent_id: values[1], name: values[2], token_hash: values[3], scopes_json: values[4], created_at: values[5], expires_at: values[6], last_used_at: null, revoked_at: null });
          if (sql.includes("UPDATE agent_credentials SET revoked_at")) {
            const row = credentials.find(item => item.id === values[1] || item.agent_id === values[1]);
            if (row) row.revoked_at = values[0];
            if (sql.includes("agent_id = ?")) credentials.filter(item => item.agent_id === values[1]).forEach(item => item.revoked_at = values[0]);
          }
          if (sql.includes("UPDATE agent_credentials SET last_used_at")) {
            const row = credentials.find(item => item.id === values[1]);
            if (row) row.last_used_at = values[0];
          }
          if (sql.includes("INSERT INTO agent_security_events")) securityEvents.push({ id: values[0], agent_id: values[1], event_type: "scope.denied", detail: values[2], created_at: values[3] });
          if (sql.includes("UPDATE agents SET status")) {
            const row = agents.find(item => item.id === values[3] || item.id === values[2]);
            if (row) { row.status = values[0] === "active" || values[0] === "suspended" || values[0] === "revoked" ? values[0] : "suspended"; row.updated_at = values[1] || values[0]; row.suspension_reason = values[2] || null; }
          }
          if (sql.includes("UPDATE agents SET status = 'suspended'")) {
            const row = agents.find(item => item.id === values[2]);
            if (row) { row.status = "suspended"; row.updated_at = values[0]; row.suspension_reason = values[1]; }
          }
          return { success: true };
        },
        async first() {
          if (sql.includes("SELECT id, revoked_at FROM agent_credentials WHERE id = ?")) {
            const credential = credentials.find(item => item.id === values[0]);
            return credential ? { id: credential.id, revoked_at: credential.revoked_at } : null;
          }
          if (sql.includes("JOIN agents")) {
            const c = credentials.find(item => item.id === values[0]);
            const a = c && agents.find(item => item.id === c.agent_id);
            return c && a ? { ...c, role: a.role, agent_status: a.status } : null;
          }
          if (sql.includes("FROM skill_registry WHERE id")) return skillRegistry.find(item => item.id === values[0] && item.version === values[1]) || null;
          if (sql.includes("FROM agents WHERE id")) return agents.find(item => item.id === values[0]) || null;
          if (sql.includes("SELECT daily_limit, status FROM agents")) {
            const a = agents.find(item => item.id === values[0]);
            return a ? { daily_limit: a.daily_limit, status: a.status } : null;
          }
          if (sql.includes("SELECT COUNT(*) AS count FROM agent_security_events")) return { count: securityEvents.filter(e => e.agent_id === values[0] && e.created_at >= values[1]).length };
          if (sql.includes("INSERT INTO agent_usage")) {
            const key = values[0] + ":" + values[1], count = usage.get(key) || 0;
            const agent = agents.find(item => item.id === values[0]);
            if (!agent || count >= values[2]) return null;
            usage.set(key, count + 1);
            return { request_count: count + 1 };
          }
          return null;
        },
        async all() {
          if (sql.includes("FROM memory")) return { results: memory.filter(item => { const terms = values.filter(value => typeof value === "string" && value.startsWith("%")).map(value => value.slice(1,-1).toLowerCase()); return !terms.length || terms.some(term => item.content.toLowerCase().includes(term) || item.category.toLowerCase().includes(term)); }) };
          if (sql.includes("FROM skill_registry")) return { results: skillRegistry };
          if (sql.includes("FROM agent_credentials")) return { results: credentials.map(({ token_hash, ...item }) => item) };
          if (sql.includes("FROM agents")) return { results: agents };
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

test("Context injection retrieves bounded relevant memory only for memory:read roles", async () => {
  const db = fakeDb();
  db.memory.push(
    { id: "m1", category: "project", content: "MA Core digital-lifeform uses persistent long-term memory.", created_at: "2026-12-22T10:00:00.000Z" },
    { id: "m2", category: "research", content: "Unrelated cloud networking notes.", created_at: "2026-12-22T11:00:00.000Z" },
    { id: "m3", category: "project", content: "MA Core memory retrieval must remain bounded.", created_at: "2026-12-22T12:00:00.000Z" }
  );
  const env = { DB: db };
  const context = await buildMemoryContext(env, "analyst", "MA Core memory");
  assert.match(context, /Relevant long-term memory/);
  assert.match(context, /MA Core/);
  assert.doesNotMatch(context, /Unrelated cloud networking/);
  assert.ok(context.length <= 2500);
  assert.equal((context.match(/\[[1-3]\]/g) || []).length <= 3, true);
  assert.equal(await buildMemoryContext(env, "worker", "MA Core memory"), "");
  assert.equal(await buildMemoryContext(env, "unknown", "MA Core memory"), "");
  assert.equal(await buildMemoryContext(env, "analyst", "  "), "");
});

test("Memory association ranks related records and excludes weak matches", () => {
  const ranked = rankMemoryAssociations(
    "MA Core digital-lifeform memory retrieval and persistent agent context",
    "project",
    [
      { id: "a", category: "project", content: "MA Core agent context uses persistent memory retrieval" },
      { id: "b", category: "notes", content: "MA Core agent context uses persistent memory retrieval" },
      { id: "c", category: "finance", content: "Quarterly budget and expense forecast" }
    ],
    5
  );
  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].id, "a");
  assert.ok(ranked[0].score > ranked[1].score);
  assert.ok(ranked[0].sharedTerms.length >= 2);
  assert.equal(rankMemoryAssociations("one two", "general", [{ id: "x", content: "unrelated words" }]).length, 0);
  assert.equal(rankMemoryAssociations("MA Core memory", "project", [{ id: "x", content: "MA Core memory" }], 50).length <= 10, true);
});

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


test("Agent Registry creates role-bound identities and Credential Manager issues linked one-time tokens", async () => {
  const db = fakeDb(), env = { MA_ADMIN_TOKEN: "admin-token", DB: db };
  const agent = await registerAgent(env, "research-agent", "researcher");
  assert.equal(agent.dailyLimit, 60);
  assert.deepEqual(agent.scopes, ["ai:consult", "ai:providers:read", "tools:invoke", "skills:run", "memory:read", "memory:write"]);
  const response = await worker.fetch(request("/api/credentials", "POST", { agentId: agent.id, scopes: ["ai:consult"], expiresInDays: 7 }), env);
  const body = await response.json();
  assert.equal(response.status, 201);
  assert.match(body.token, /^ma_live_[0-9a-f-]{36}\.[0-9a-f]{64}$/);
  assert.equal(body.credential.agentId, agent.id);
  assert.equal(db.credentials[0].agent_id, agent.id);
  assert.notEqual(db.credentials[0].token_hash, body.token);
  assert.equal(JSON.stringify(db.credentials).includes(body.token), false);
});

test("Memory search ranks relevant records and enforces read scope", async () => {
  const db = fakeDb(), env = { MA_ADMIN_TOKEN: "admin-token", DB: db };
  for (const [category, content] of [
    ["project", "MA Core persistent memory and long-term recall"],
    ["research", "Cloud architecture and durable task orchestration"],
    ["project", "Memory retrieval should prioritize relevant Core context"]
  ]) {
    const saved = await worker.fetch(request("/api/memory", "POST", { category, content }), env);
    assert.equal(saved.status, 201);
  }
  const search = await worker.fetch(request("/api/memory/search?q=MA%20Core%20memory&limit=2"), env);
  const body = await search.json();
  assert.equal(search.status, 200);
  assert.equal(body.count, 2);
  assert.equal(body.memory[0].relevance >= body.memory[1].relevance, true);
  assert.equal(body.memory[0].content.includes("MA Core"), true);
  assert.equal((await worker.fetch(request("/api/memory/search?q=%20%20"), env)).status, 400);

  const agent = await registerAgent(env, "memory-search-reader", "analyst");
  const issued = await worker.fetch(request("/api/credentials", "POST", { agentId: agent.id, scopes: ["memory:read"] }), env);
  const token = (await issued.json()).token;
  const denied = await worker.fetch(new Request("https://ma.example/api/memory/search?q=Core", { headers: { authorization: "Bearer " + token } }), env);
  assert.equal(denied.status, 200);
  const workerAgent = await registerAgent(env, "memory-search-denied", "worker");
  const workerCredential = await worker.fetch(request("/api/credentials", "POST", { agentId: workerAgent.id }), env);
  const workerToken = (await workerCredential.json()).token;
  const forbidden = await worker.fetch(new Request("https://ma.example/api/memory/search?q=Core", { headers: { authorization: "Bearer " + workerToken } }), env);
  assert.equal(forbidden.status, 403);
});

test("Memory endpoints enforce role-bound read and write scopes", async () => {
  const db = fakeDb(), env = { MA_ADMIN_TOKEN: "admin-token", DB: db };
  const createAgentToken = async (name, role) => {
    const agent = await registerAgent(env, name, role);
    const response = await worker.fetch(request("/api/credentials", "POST", { agentId: agent.id }), env);
    assert.equal(response.status, 201);
    return (await response.json()).token;
  };
  const agentCall = (token, path, method = "GET", body) => new Request("https://ma.example" + path, {
    method,
    headers: { authorization: "Bearer " + token, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  });

  const workerToken = await createAgentToken("memory-isolated-worker", "worker");
  assert.equal((await worker.fetch(agentCall(workerToken, "/api/memory"), env)).status, 403);
  assert.equal((await worker.fetch(agentCall(workerToken, "/api/memory", "POST", { content: "private" }), env)).status, 403);

  const analyst = await registerAgent(env, "memory-reader", "analyst");
  assert.equal(analyst.scopes.includes("memory:read"), true);
  const analystCredential = await worker.fetch(request("/api/credentials", "POST", { agentId: analyst.id, scopes: ["memory:read"] }), env);
  assert.equal(analystCredential.status, 201);
  const analystToken = (await analystCredential.json()).token;
  const analystRead = await worker.fetch(agentCall(analystToken, "/api/memory"), env);
  assert.equal(analystRead.status, 200, JSON.stringify(await analystRead.json()));
  assert.equal((await worker.fetch(agentCall(analystToken, "/api/memory", "POST", { content: "not allowed" }), env)).status, 403);

  const researcherToken = await createAgentToken("memory-writer", "researcher");
  assert.equal((await worker.fetch(agentCall(researcherToken, "/api/memory"), env)).status, 200);
  const saved = await worker.fetch(agentCall(researcherToken, "/api/memory", "POST", { content: "verified research note", category: "research" }), env);
  assert.equal(saved.status, 201);
  assert.equal(db.writes.some(write => write.sql.includes("INSERT INTO memory")), true);
  assert.equal(db.securityEvents.length, 3);
});

test("Persisted credential scopes cannot exceed the agent role ceiling", async () => {
  const db = fakeDb(), env = { MA_ADMIN_TOKEN: "admin-token", DB: db };
  const agent = await registerAgent(env, "tampered-worker", "worker");
  const created = await worker.fetch(request("/api/credentials", "POST", { agentId: agent.id }), env);
  assert.equal(created.status, 201);
  const { token } = await created.json();

  // Simulate an over-privileged D1 row caused by corruption or an unsafe manual edit.
  db.credentials[0].scopes_json = JSON.stringify(["ai:consult", "tools:invoke", "skills:run", "memory:read", "memory:write", "admin:*"]);
  const response = await worker.fetch(new Request("https://ma.example/api/memory", {
    headers: { authorization: "Bearer " + token }
  }), env);
  assert.equal(response.status, 403);
});

test("Agent credential is restricted to granted scopes and cannot access admin routes", async () => {
  const db = fakeDb(), env = { MA_ADMIN_TOKEN: "admin-token", DB: db, AI: { async run(model) { return { response: model }; } } };
  const agent = await registerAgent(env, "consult-only", "worker");
  const created = await worker.fetch(request("/api/credentials", "POST", { agentId: agent.id }), env);
  const { token } = await created.json();
  const agentRequest = (path, method = "GET", body) => new Request("https://ma.example" + path, {
    method, headers: { authorization: "Bearer " + token, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const consult = await worker.fetch(agentRequest("/api/agent/ai/consult", "POST", { prompt: "test" }), env);
  assert.equal(consult.status, 200);
  assert.equal((await worker.fetch(agentRequest("/api/ai/providers"), env)).status, 403);
  assert.equal((await worker.fetch(agentRequest("/api/tasks"), env)).status, 403);
  const catalog = await worker.fetch(agentRequest("/api/agent/tools"), env);
  assert.equal(catalog.status, 200);
  assert.deepEqual((await catalog.json()).tools.map(tool => tool.name), ["system.time"]);
  const clock = await worker.fetch(agentRequest("/api/agent/tools/run", "POST", { tool: "system.time", input: {} }), env);
  assert.equal(clock.status, 200);
  assert.equal(typeof (await clock.json()).result.utc, "string");
  const skillCatalog = await worker.fetch(agentRequest("/api/agent/skills"), env);
  assert.equal(skillCatalog.status, 200);
  assert.deepEqual((await skillCatalog.json()).skills.map(skill => skill.id), ["system.clock-check"]);
  const skillRun = await worker.fetch(agentRequest("/api/agent/skills/run", "POST", { skill: "system.clock-check", input: {} }), env);
  assert.equal(skillRun.status, 200);
  const skillBody = await skillRun.json();
  assert.equal(skillBody.status, "completed");
  assert.equal(skillBody.skill.version, "1.0.0");
  assert.equal(typeof skillBody.steps[0].result.utc, "string");
  const deniedSkill = await worker.fetch(agentRequest("/api/agent/skills/run", "POST", { skill: "memory.recall", input: { query: "agent" } }), env);
  assert.equal(deniedSkill.status, 403);
});


test("orchestrated tasks reject invalid provider quorum before writing task records", async () => {
  const db = fakeDb();
  const env = { MA_ADMIN_TOKEN: "admin-token", AI: { async run(model) { return { response: model }; } }, DB: db };
  const agent = await registerAgent(env, "task-config-agent", "worker");
  const response = await worker.fetch(request("/api/tasks", "POST", {
    title: "Invalid quorum",
    steps: [{ agentId: agent.id, instruction: "Run a bounded task" }],
    providers: ["cloudflare-ai"],
    minResponses: 2
  }), env);
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "TASK_MIN_RESPONSES_INVALID");
  assert.equal(db.writes.some(write => write.sql.includes("INSERT INTO tasks")), false);
});

test("Agent daily quota is enforced and denied scope attempts auto-suspend the agent", async () => {
  const db = fakeDb(), env = { MA_ADMIN_TOKEN: "admin-token", DB: db, AI: { async run(model) { return { response: model }; } } };
  const agent = await registerAgent(env, "limited-agent", "worker", 1);
  const created = await worker.fetch(request("/api/credentials", "POST", { agentId: agent.id }), env);
  const { token } = await created.json();
  const agentCall = (path, method = "GET", body) => new Request("https://ma.example" + path, {
    method, headers: { authorization: "Bearer " + token, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  assert.equal((await worker.fetch(agentCall("/api/agent/ai/consult", "POST", { prompt: "one" }), env)).status, 200);
  assert.equal((await worker.fetch(agentCall("/api/agent/ai/consult", "POST", { prompt: "two" }), env)).status, 429);
  const unlimitedAgent = await registerAgent(env, "scope-test", "worker");
  const second = await worker.fetch(request("/api/credentials", "POST", { agentId: unlimitedAgent.id }), env);
  const secondToken = (await second.json()).token;
  for (let i = 0; i < 3; i++) {
    const denied = new Request("https://ma.example/api/tasks", { headers: { authorization: "Bearer " + secondToken } });
    assert.equal((await worker.fetch(denied, env)).status, 403);
  }
  assert.equal(db.agents.find(item => item.id === unlimitedAgent.id).status, "suspended");
  const blocked = new Request("https://ma.example/api/agent/ai/consult", {
    method: "POST", headers: { authorization: "Bearer " + secondToken, "content-type": "application/json" }, body: JSON.stringify({ prompt: "blocked" })
  });
  assert.equal((await worker.fetch(blocked, env)).status, 401);
});

test("Credential deletion revokes an existing token immediately", async () => {
  const db = fakeDb(), env = { MA_ADMIN_TOKEN: "admin-token", DB: db, AI: { async run(model) { return { response: model }; } } };
  const agent = await registerAgent(env, "revocation-test-agent", "worker");
  const created = await worker.fetch(request("/api/credentials", "POST", { agentId: agent.id }), env);
  assert.equal(created.status, 201);
  const credential = await created.json();
  const call = () => new Request("https://ma.example/api/agent/ai/consult", {
    method: "POST",
    headers: { authorization: "Bearer " + credential.token, "content-type": "application/json" },
    body: JSON.stringify({ prompt: "before and after revocation" })
  });
  assert.equal((await worker.fetch(call(), env)).status, 200);
  const revoked = await worker.fetch(request("/api/credentials/" + credential.credential.id, "DELETE"), env);
  assert.equal(revoked.status, 200);
  assert.equal((await revoked.json()).status, "revoked");
  assert.ok(db.credentials[0].revoked_at);
  assert.equal((await worker.fetch(call(), env)).status, 401);
});

test("Administrator suspension blocks existing credentials and revocation is permanent", async () => {
  const db = fakeDb(), env = { MA_ADMIN_TOKEN: "admin-token", DB: db };
  const agent = await registerAgent(env, "temporary-agent", "worker");
  const created = await worker.fetch(request("/api/credentials", "POST", { agentId: agent.id }), env);
  const body = await created.json();
  const suspended = await worker.fetch(request("/api/agents/" + agent.id, "PATCH", { status: "suspended", reason: "review" }), env);
  assert.equal(suspended.status, 200);
  const agentRequest = new Request("https://ma.example/api/agent/ai/consult", {
    method: "POST", headers: { authorization: "Bearer " + body.token, "content-type": "application/json" }, body: JSON.stringify({ prompt: "test" })
  });
  assert.equal((await worker.fetch(agentRequest, env)).status, 401);
  await worker.fetch(request("/api/agents/" + agent.id, "PATCH", { status: "revoked" }), env);
  assert.equal((await worker.fetch(request("/api/agents/" + agent.id, "PATCH", { status: "active" }), env)).status, 409);
});

test("Agent can execute a bounded multi-step context skill through the Tool Gateway", async () => {
  const db = fakeDb(), env = { MA_ADMIN_TOKEN: "admin-token", DB: db };
  const agent = await registerAgent(env, "context-agent", "researcher");
  const created = await worker.fetch(request("/api/credentials", "POST", { agentId: agent.id }), env);
  const { token } = await created.json();
  const agentCall = new Request("https://ma.example/api/agent/skills/run", {
    method: "POST",
    headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: JSON.stringify({ skill: "context.snapshot", input: { query: "MA Core" } })
  });
  const response = await worker.fetch(agentCall, env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.status, "completed");
  assert.deepEqual(body.steps.map(step => step.tool), ["memory.search", "system.time"]);
  assert.equal(body.steps[0].result.count, 0);
  assert.equal(typeof body.steps[1].result.utc, "string");
  assert.equal(body.usage.dailyCount, 2);
  assert.equal(db.usage.get(agent.id + ":" + new Date().toISOString().slice(0, 10)), 2);
});


test("MA Core proxies PhoneBridge commands and one-click approvals only for administrators", async () => {
  const calls = [];
  const env = {
    MA_ADMIN_TOKEN: "admin-token",
    MA_PHONE_BRIDGE_ADMIN_TOKEN: "bridge-admin-secret",
    DB: fakeDb(),
    PHONE_BRIDGE: { fetch: async request => {
      calls.push({ url: request.url, method: request.method, authorization: request.headers.get("authorization") });
      if (request.url.endsWith("/v1/admin/devices")) return new Response(JSON.stringify({ devices: [{ id: "phone-1" }] }), { status: 200 });
      if (request.url.endsWith("/v1/commands")) return new Response(JSON.stringify({ command: { id: "00000000-0000-4000-8000-000000000001", status: "awaiting_approval" } }), { status: 201 });
      if (request.url.endsWith("/v1/admin/commands/00000000-0000-4000-8000-000000000001/approve")) return new Response(JSON.stringify({ id: "00000000-0000-4000-8000-000000000001", status: "queued" }), { status: 200 });
      return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
    } }
  };
  const devices = await worker.fetch(request("/api/phone-bridge/devices"), env);
  assert.equal(devices.status, 200);
  assert.equal((await devices.json()).devices[0].id, "phone-1");
  const created = await worker.fetch(request("/api/phone-bridge/commands", "POST", {
    deviceId: "phone-1", action: "back", payload: {}, approved: true
  }), env);
  assert.equal(created.status, 201);
  assert.equal((await created.json()).command.status, "awaiting_approval");
  const approved = await worker.fetch(request("/api/phone-bridge/commands/00000000-0000-4000-8000-000000000001/approve", "POST", {}), env);
  assert.equal(approved.status, 200);
  assert.equal((await approved.json()).status, "queued");
  assert.deepEqual(calls.map(call => call.url), [
    "https://phone-bridge.internal/v1/admin/devices",
    "https://phone-bridge.internal/v1/commands",
    "https://phone-bridge.internal/v1/admin/commands/00000000-0000-4000-8000-000000000001/approve"
  ]);
  assert.equal(calls.every(call => call.authorization === "Bearer bridge-admin-secret"), true);
});


test("MA Core agent credentials cannot proxy phone control commands", async () => {
  const db = fakeDb(), env = { MA_ADMIN_TOKEN: "admin-token", MA_PHONE_BRIDGE_ADMIN_TOKEN: "bridge-secret", DB: db };
  const agent = await registerAgent(env, "phone-worker", "worker");
  const created = await worker.fetch(request("/api/credentials", "POST", { agentId: agent.id }), env);
  const { token } = await created.json();
  const response = await worker.fetch(new Request("https://ma.example/api/phone-bridge/commands", {
    method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: JSON.stringify({ deviceId: "phone-1", action: "home", payload: {} })
  }), env);
  assert.equal(response.status, 403);
});

test("supervisor bridge credentials can dispatch and read tasks without admin access", async () => {
  const db = fakeDb(), env = { MA_ADMIN_TOKEN: "admin-token", DB: db };
  const supervisor = await registerAgent(env, "ma-chatgpt-bridge", "supervisor");
  const issued = await worker.fetch(request("/api/credentials", "POST", {
    agentId: supervisor.id, scopes: ["tasks:dispatch", "tasks:read", "memory:read"]
  }), env);
  assert.equal(issued.status, 201);
  const token = (await issued.json()).token;
  const bridgeRequest = (path, method = "GET", body) => new Request("https://ma.example" + path, {
    method,
    headers: { authorization: "Bearer " + token, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  });

  const tasks = await worker.fetch(bridgeRequest("/api/tasks"), env);
  assert.equal(tasks.status, 200);
  assert.deepEqual((await tasks.json()).tasks, []);

  const mcpInit = await worker.fetch(bridgeRequest("/api/mcp", "POST", {
    jsonrpc: "2.0", id: 1, method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "worker-test", version: "1" } }
  }), env);
  assert.equal(mcpInit.status, 200);
  assert.equal((await mcpInit.json()).result.serverInfo.name, "ma-core-mcp-bridge");

  const mcpTools = await worker.fetch(bridgeRequest("/api/mcp", "POST", {
    jsonrpc: "2.0", id: 2, method: "tools/list"
  }), env);
  assert.equal(mcpTools.status, 200);
  assert.deepEqual((await mcpTools.json()).result.tools.map(tool => tool.name), [
    "ma_team_dispatch", "ma_tasks_list", "ma_task_get", "ma_task_messages", "ma_memory_search", "ma_team_intelligence", "ma_mcp_tools_list", "ma_mcp_tool_call"
  ]);

  const mcpDispatch = await worker.fetch(bridgeRequest("/api/mcp", "POST", {
    jsonrpc: "2.0", id: 3, method: "tools/call",
    params: { name: "ma_team_dispatch", arguments: { objective: "Try to dispatch with no full specialist team" } }
  }), env);
  const mcpDispatchResult = (await mcpDispatch.json()).result;
  assert.equal(mcpDispatch.status, 200);
  assert.equal(mcpDispatchResult.isError, true);
  assert.match(mcpDispatchResult.content[0].text, /TEAM_ROLE_UNAVAILABLE/);

  const dispatch = await worker.fetch(bridgeRequest("/api/team/dispatch", "POST", {
    objective: "Delegate a bounded MA Core integration task"
  }), env);
  assert.equal(dispatch.status, 409);
  assert.equal((await dispatch.json()).error, "TEAM_ROLE_UNAVAILABLE");

  assert.equal((await worker.fetch(bridgeRequest("/api/tasks", "POST", {
    title: "Must remain admin-only", steps: []
  }), env)).status, 403);
  assert.equal((await worker.fetch(bridgeRequest("/api/team/performance"), env)).status, 403);
});

test("non-supervisor agents cannot use delegated task bridge routes", async () => {
  const db = fakeDb(), env = { MA_ADMIN_TOKEN: "admin-token", DB: db };
  const workerAgent = await registerAgent(env, "unprivileged-bridge-worker", "worker");
  const issued = await worker.fetch(request("/api/credentials", "POST", { agentId: workerAgent.id }), env);
  const token = (await issued.json()).token;
  const read = new Request("https://ma.example/api/tasks", { headers: { authorization: "Bearer " + token } });
  const dispatch = new Request("https://ma.example/api/team/auto-dispatch", {
    method: "POST",
    headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: JSON.stringify({ objective: "Try to dispatch without permission" })
  });
  assert.equal((await worker.fetch(read, env)).status, 403);
  assert.equal((await worker.fetch(dispatch, env)).status, 403);
});

test("MCP credential setup page is served without exposing or requiring admin credentials", async () => {
  const response = await worker.fetch(new Request("https://ma.example/mcp-setup"), {});
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/html/);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.match(response.headers.get("content-security-policy"), /connect-src 'self'/);
  const html = await response.text();
  assert.match(html, /MA Core · Kết nối MCP/);
  assert.match(html, /tasks:dispatch/);
  assert.match(html, /tasks:read/);
  assert.match(html, /api\/mcp/);
});
