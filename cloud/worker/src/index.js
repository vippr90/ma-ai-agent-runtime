import { AIProviderClient } from "../../../src/provider-client.js";
import { MultiIntelligenceNetwork } from "../../../src/multi-intelligence.js";

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});
const now = () => new Date().toISOString();
const id = () => crypto.randomUUID();
const DEFAULT_CF_MODEL = "@cf/zai-org/glm-4.7-flash";
const DEFAULT_CF_GEMMA_MODEL = "@cf/google/gemma-4-26b-a4b-it";
const PROVIDER_CATALOG = Object.freeze({
  "cloudflare-ai": { type: "cloudflare-workers-ai" },
  "cloudflare-ai-gemma": { type: "cloudflare-workers-ai" },
  openai:     { type: "openai-compatible", baseUrl: "https://api.openai.com/v1", key: "OPENAI_API_KEY" },
  groq:       { type: "openai-compatible", baseUrl: "https://api.groq.com/openai/v1", key: "GROQ_API_KEY" },
  deepseek:   { type: "openai-compatible", baseUrl: "https://api.deepseek.com/v1", key: "DEEPSEEK_API_KEY" },
  mistral:    { type: "openai-compatible", baseUrl: "https://api.mistral.ai/v1", key: "MISTRAL_API_KEY" },
  cerebras:   { type: "openai-compatible", baseUrl: "https://api.cerebras.ai/v1", key: "CEREBRAS_API_KEY" },
  anthropic:  { type: "anthropic", baseUrl: "https://api.anthropic.com", key: "ANTHROPIC_API_KEY" },
  gemini:     { type: "gemini", baseUrl: "https://generativelanguage.googleapis.com", key: "GEMINI_API_KEY" }
});
const SAFE_ERROR = "Provider request failed";
const CREDENTIAL_SCOPES = Object.freeze(["ai:consult", "ai:providers:read"]);
function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function hashCredential(token) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}
function randomTokenPart(bytes = 32) {
  const data = new Uint8Array(bytes);
  crypto.getRandomValues(data);
  return [...data].map(byte => byte.toString(16).padStart(2, "0")).join("");
}
async function authenticateAgent(request, env) {
  const authorization = request.headers.get("authorization") || "";
  const match = /^Bearer (ma_live_([0-9a-f-]{36})\.([0-9a-f]{64}))$/i.exec(authorization);
  if (!match) return null;
  const token = match[1], credentialId = match[2];
  const row = await env.DB.prepare("SELECT id, token_hash, scopes_json, expires_at, revoked_at FROM agent_credentials WHERE id = ?").bind(credentialId).first();
  if (!row || row.revoked_at || Date.parse(row.expires_at) <= Date.now()) return null;
  const suppliedHash = await hashCredential(token);
  if (!constantTimeEqual(suppliedHash, row.token_hash)) return null;
  await env.DB.prepare("UPDATE agent_credentials SET last_used_at = ? WHERE id = ?").bind(now(), credentialId).run();
  let scopes = [];
  try { scopes = JSON.parse(row.scopes_json); } catch { return null; }
  return { id: row.id, scopes };
}
function hasScope(identity, scope) {
  return Boolean(identity && Array.isArray(identity.scopes) && identity.scopes.includes(scope));
}


function authorized(request, env) {
  const expected = env.MA_ADMIN_TOKEN;
  return Boolean(expected && (request.headers.get("authorization") || "") === `Bearer ${expected}`);
}
async function recordEvent(env, type, detail = "") {
  await env.DB.prepare("INSERT INTO events (id, event_type, detail, created_at) VALUES (?, ?, ?, ?)")
    .bind(id(), type, String(detail).slice(0, 300), now()).run();
}
function providerConfig(env) {
  let requested = [];
  try {
    requested = JSON.parse(env.MA_MIN_PROVIDER_CONFIG || JSON.stringify([
      { id: "cloudflare-ai", model: DEFAULT_CF_MODEL, enabled: true },
      { id: "cloudflare-ai-gemma", model: DEFAULT_CF_GEMMA_MODEL, enabled: true }
    ]));
  } catch { throw new Error("Invalid MA_MIN_PROVIDER_CONFIG"); }
  if (!Array.isArray(requested) || requested.length > 7) throw new Error("MA_MIN_PROVIDER_CONFIG must be an array of at most 7 providers");
  const seen = new Set();
  return requested.filter(item => item && item.enabled !== false).map(item => {
    const spec = PROVIDER_CATALOG[item.id];
    if (!spec || seen.has(item.id)) throw new Error("Unknown or duplicate provider configuration");
    seen.add(item.id);
    if (typeof item.model !== "string" || !item.model.trim() || item.model.length > 160) throw new Error("Each provider requires a valid model");
    const isCloudflare = spec.type === "cloudflare-workers-ai";
    const apiKey = spec.key ? env[spec.key] : undefined;
    return {
      id: item.id, type: spec.type, baseUrl: spec.baseUrl, model: item.model.trim(),
      apiKey, ai: isCloudflare ? env.AI : undefined,
      configured: isCloudflare ? Boolean(env.AI?.run) : Boolean(apiKey)
    };
  });
}
function buildNetwork(config) {
  const network = new MultiIntelligenceNetwork();
  for (const provider of config.filter(item => item.configured)) {
    network.register(new AIProviderClient({
      id: provider.id, type: provider.type, baseUrl: provider.baseUrl, model: provider.model,
      apiKey: provider.apiKey, ai: provider.ai, timeoutMs: 25_000
    }));
  }
  return network;
}
async function hashPrompt(prompt) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(prompt));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}
async function handleApi(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (path === "/api/health" && request.method === "GET") {
    return json({ ok: true, service: "ma-cloud-workspace", timestamp: now() });
  }
  const isAdmin = authorized(request, env);
  const identity = isAdmin ? null : await authenticateAgent(request, env);
  if (!isAdmin && !identity) return json({ error: "Unauthorized" }, 401);

  if (path.startsWith("/api/credentials") && !isAdmin) return json({ error: "Admin authorization required" }, 403);
  if (path === "/api/credentials" && request.method === "POST") {
    let body;
    try { body = await request.json(); } catch { return json({ error: "Invalid JSON" }, 400); }
    const name = typeof body.name === "string" ? body.name.trim().slice(0, 80) : "";
    const scopes = Array.isArray(body.scopes) ? [...new Set(body.scopes)] : [];
    const expiresInDays = Number.isInteger(body.expiresInDays) ? body.expiresInDays : 30;
    if (!name) return json({ error: "A credential name is required" }, 400);
    if (!scopes.length || scopes.length > CREDENTIAL_SCOPES.length || scopes.some(scope => !CREDENTIAL_SCOPES.includes(scope))) {
      return json({ error: "One or more unsupported scopes were requested" }, 400);
    }
    if (expiresInDays < 1 || expiresInDays > 365) return json({ error: "expiresInDays must be between 1 and 365" }, 400);
    const credentialId = id();
    const token = "ma_live_" + credentialId + "." + randomTokenPart();
    const createdAt = now();
    const expiresAt = new Date(Date.now() + expiresInDays * 86400_000).toISOString();
    const tokenHash = await hashCredential(token);
    await env.DB.prepare("INSERT INTO agent_credentials (id, name, token_hash, scopes_json, created_at, expires_at, last_used_at, revoked_at) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL)")
      .bind(credentialId, name, tokenHash, JSON.stringify(scopes), createdAt, expiresAt).run();
    await recordEvent(env, "credential.created", credentialId + ":" + scopes.join(","));
    return json({ credential: { id: credentialId, name, scopes, createdAt, expiresAt }, token, warning: "Copy this token now. It cannot be retrieved again." }, 201);
  }
  if (path === "/api/credentials" && request.method === "GET") {
    const result = await env.DB.prepare("SELECT id, name, scopes_json, created_at, expires_at, last_used_at, revoked_at FROM agent_credentials ORDER BY created_at DESC LIMIT 100").all();
    return json({ credentials: (result.results || []).map(row => ({ id: row.id, name: row.name, scopes: JSON.parse(row.scopes_json), createdAt: row.created_at, expiresAt: row.expires_at, lastUsedAt: row.last_used_at, revokedAt: row.revoked_at, status: row.revoked_at ? "revoked" : Date.parse(row.expires_at) <= Date.now() ? "expired" : "active" })) });
  }
  if (path.startsWith("/api/credentials/") && request.method === "DELETE") {
    const credentialId = path.slice("/api/credentials/".length);
    if (!/^[0-9a-f-]{36}$/i.test(credentialId)) return json({ error: "Invalid credential id" }, 400);
    const row = await env.DB.prepare("SELECT id, revoked_at FROM agent_credentials WHERE id = ?").bind(credentialId).first();
    if (!row) return json({ error: "Credential not found" }, 404);
    if (!row.revoked_at) {
      await env.DB.prepare("UPDATE agent_credentials SET revoked_at = ? WHERE id = ?").bind(now(), credentialId).run();
      await recordEvent(env, "credential.revoked", credentialId);
    }
    return json({ id: credentialId, status: "revoked" });
  }

  if (path === "/api/ai/providers" && request.method === "GET") {
    if (!isAdmin && !hasScope(identity, "ai:providers:read")) return json({ error: "Insufficient scope" }, 403);
    const config = providerConfig(env);
    return json({ providers: config.map(({ id, type, model, configured }) => ({ id, type, model, configured, status: configured ? "ready" : "missing_credentials" })) });
  }
  if ((path === "/api/ai/consult" && isAdmin || path === "/api/agent/ai/consult" && hasScope(identity, "ai:consult")) && request.method === "POST") {
    let body;
    try { body = await request.json(); } catch { return json({ error: "Invalid JSON" }, 400); }
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    if (!prompt || prompt.length > 10_000) return json({ error: "prompt must contain 1–10000 characters" }, 400);
    const config = providerConfig(env);
    const network = buildNetwork(config);
    const available = network.list().map(provider => provider.id);
    const selected = Array.isArray(body.providers) ? body.providers : available;
    if (!selected.length || selected.length > 7 || selected.some(item => typeof item !== "string" || !available.includes(item))) {
      return json({ error: "Select one or more configured providers" }, 400);
    }
    const minResponses = Number.isInteger(body.minResponses) ? body.minResponses : 1;
    if (minResponses < 1 || minResponses > selected.length) return json({ error: "minResponses is out of range" }, 400);
    const runId = id(), createdAt = now(), promptHash = await hashPrompt(prompt);
    try {
      const result = await network.consult({
        prompt, providers: selected, minResponses,
        system: typeof body.system === "string" ? body.system.slice(0, 3000) : "You are an independent AI analyst. Give a concise, evidence-aware response.",
        maxTokens: Number.isInteger(body.maxTokens) ? Math.min(1024, Math.max(64, body.maxTokens)) : 1024
      });
      const resultJson = JSON.stringify(result);
      await env.DB.prepare("INSERT INTO ai_runs (id, prompt_hash, status, requested, succeeded, result_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .bind(runId, promptHash, result.status, result.requested, result.succeeded, resultJson, createdAt).run();
      await recordEvent(env, "ai.consult.completed", `${runId}:${result.succeeded}/${result.requested}`);
      return json({ runId, ...result, createdAt });
    } catch (error) {
      const failures = Array.isArray(error.failures) ? error.failures.map(item => ({ provider: item.provider, error: SAFE_ERROR })) : [];
      await env.DB.prepare("INSERT INTO ai_runs (id, prompt_hash, status, requested, succeeded, result_json, created_at) VALUES (?, ?, 'failed', ?, 0, ?, ?)")
        .bind(runId, promptHash, selected.length, JSON.stringify({ failures }), createdAt).run();
      await recordEvent(env, "ai.consult.failed", runId);
      return json({ runId, status: "failed", error: error.code || "PROVIDER_FAILURE", failures, createdAt }, 502);
    }
  }
  if (!isAdmin) return json({ error: "Insufficient scope" }, 403);

  if (path.startsWith("/api/ai/runs/") && request.method === "GET") {
    const runId = path.slice("/api/ai/runs/".length);
    if (!/^[0-9a-f-]{36}$/i.test(runId)) return json({ error: "Invalid run id" }, 400);
    const row = await env.DB.prepare("SELECT id, status, requested, succeeded, result_json, created_at FROM ai_runs WHERE id = ?").bind(runId).first();
    if (!row) return json({ error: "Run not found" }, 404);
    return json({ ...row, result: JSON.parse(row.result_json) });
  }
  if (path === "/api/tasks" && request.method === "GET") {
    const result = await env.DB.prepare("SELECT id, title, description, status, created_at, updated_at FROM tasks ORDER BY created_at DESC LIMIT 100").all();
    return json({ tasks: result.results || [] });
  }
  if (path === "/api/tasks" && request.method === "POST") {
    let body;
    try { body = await request.json(); } catch { return json({ error: "Invalid JSON" }, 400); }
    const title = typeof body.title === "string" ? body.title.trim().slice(0, 200) : "";
    const description = typeof body.description === "string" ? body.description.slice(0, 5000) : "";
    if (!title) return json({ error: "A task title is required" }, 400);
    const timestamp = now(), taskId = id();
    await env.DB.prepare("INSERT INTO tasks (id, title, description, status, created_at, updated_at) VALUES (?, ?, ?, 'queued', ?, ?)")
      .bind(taskId, title, description, timestamp, timestamp).run();
    await recordEvent(env, "task.queued", taskId);
    return json({ task: { id: taskId, title, description, status: "queued", created_at: timestamp } }, 201);
  }
  if (path === "/api/memory" && request.method === "GET") {
    const result = await env.DB.prepare("SELECT id, category, content, created_at FROM memory ORDER BY created_at DESC LIMIT 100").all();
    return json({ memory: result.results || [] });
  }
  if (path === "/api/memory" && request.method === "POST") {
    let body;
    try { body = await request.json(); } catch { return json({ error: "Invalid JSON" }, 400); }
    const content = typeof body.content === "string" ? body.content.trim().slice(0, 10000) : "";
    const category = typeof body.category === "string" ? body.category.trim().slice(0, 80) : "general";
    if (!content) return json({ error: "Memory content is required" }, 400);
    const memoryId = id(), timestamp = now();
    await env.DB.prepare("INSERT INTO memory (id, category, content, created_at) VALUES (?, ?, ?, ?)")
      .bind(memoryId, category || "general", content, timestamp).run();
    await recordEvent(env, "memory.saved", memoryId);
    return json({ memory: { id: memoryId, category: category || "general", content, created_at: timestamp } }, 201);
  }
  return json({ error: "Not found" }, 404);
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      try { return await handleApi(request, env); }
      catch (error) {
        console.error("MA Cloud API error", error?.message || "unknown");
        return json({ error: "Internal server error" }, 500);
      }
    }
    return env.ASSETS.fetch(request);
  },
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(recordEvent(env, "scheduler.heartbeat", controller.cron));
  }
};
