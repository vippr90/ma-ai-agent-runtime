import { D1TaskQueue } from "../../src/d1-task-queue.js";
import { D1WorkforceRunner } from "../../src/d1-workforce-runner.js";
import { createCloudWorkforce, normalizeWorkforceTask } from "./workforce.js";

const TASK_TYPES = new Set(["health_check", "github_search"]);
const MAX_BODY_BYTES = 16 * 1024;

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});
const now = () => new Date().toISOString();
const uuid = () => crypto.randomUUID();
async function idempotentTaskId(key, secret) {
  const bytes = new TextEncoder().encode(`${secret}:${key}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return "idem-" + Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function safeEqual(left, right) {
  const a = new TextEncoder().encode(String(left));
  const b = new TextEncoder().encode(String(right));
  let diff = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) diff |= (a[i] || 0) ^ (b[i] || 0);
  return diff === 0;
}

export function isAuthorized(request, expectedToken) {
  if (typeof expectedToken !== "string" || expectedToken.length === 0) return false;
  const supplied = request.headers.get("authorization") || "";
  if (!supplied.startsWith("Bearer ")) return false;
  return safeEqual(supplied.slice(7), expectedToken);
}

export function normalizeTaskRequest(body, idempotencyHeader = "") {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { error: "Request body must be a JSON object" };
  }
  const type = typeof body.type === "string" ? body.type.trim() : "";
  if (!TASK_TYPES.has(type)) {
    return { error: "Unsupported task type. Allowed types: health_check, github_search" };
  }
  const title = typeof body.title === "string" ? body.title.trim().slice(0, 200) : "";
  if (!title) return { error: "A task title is required" };

  const description = typeof body.description === "string" ? body.description.trim().slice(0, 5000) : "";
  const payload = { type };
  if (type === "github_search") {
    const query = typeof body.query === "string" ? body.query.trim().slice(0, 100) : "";
    if (query.length < 3) return { error: "github_search requires query with at least 3 characters" };
    payload.query = query;
  } else if (body.query !== undefined) {
    return { error: "health_check does not accept a query" };
  }

  const rawKey = idempotencyHeader || body.idempotency_key || "";
  if (typeof rawKey !== "string" || rawKey.length > 128 || (rawKey && !/^[A-Za-z0-9._:-]{8,128}$/.test(rawKey))) {
    return { error: "idempotency_key must be 8-128 safe characters" };
  }
  return { value: { title, description, type, payload, idempotencyKey: rawKey || null } };
}

async function recordEvent(env, type, detail = "") {
  await env.DB.prepare(
    "INSERT INTO events (id, event_type, detail, created_at) VALUES (?, ?, ?, ?)"
  ).bind(uuid(), type, String(detail).slice(0, 2000), now()).run();
}

async function findByIdempotencyKey(db, key) {
  if (!key) return null;
  return db.prepare(
    "SELECT id, title, description, status, payload_json, created_at FROM tasks WHERE idempotency_key = ?"
  ).bind(key).first();
}

function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonicalJson(value[key])).join(",") + "}";
}

export function matchesIdempotencyRequest(existing, input) {
  if (!existing || !input) return false;
  try {
    const priorPayload = JSON.parse(existing.payload_json || "{}");
    return existing.title === input.title &&
      existing.description === input.description &&
      canonicalJson(priorPayload) === canonicalJson(input.payload);
  } catch {
    return false;
  }
}

function idempotencyResponse(existing, input) {
  return matchesIdempotencyRequest(existing, input)
    ? json({ task: existing, idempotent_replay: true }, 200)
    : json({ error: "Idempotency key was already used with a different request" }, 409);
}

async function readJsonLimited(request) {
  const reader = request.body?.getReader();
  if (!reader) return { error: "Invalid JSON", status: 400 };
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) { await reader.cancel(); return { error: "Request body too large", status: 413 }; }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return { body: JSON.parse(new TextDecoder().decode(bytes)) }; }
  catch { return { error: "Invalid JSON", status: 400 }; }
}

export function normalizeMemoryRequest(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { error: "Request body must be a JSON object", status: 400 };
  }
  const content = typeof body.content === "string" ? body.content.trim() : "";
  if (!content) return { error: "Memory content is required", status: 400 };
  if (content.length > 10000) return { error: "Memory content exceeds 10000 characters", status: 400 };
  const rawCategory = body.category === undefined ? "general" : body.category;
  if (typeof rawCategory !== "string") return { error: "Memory category must be a string", status: 400 };
  const category = rawCategory.trim() || "general";
  if (category.length > 80) return { error: "Memory category exceeds 80 characters", status: 400 };
  if (/[\u0000-\u001f\u007f]/.test(category)) return { error: "Memory category contains invalid control characters", status: 400 };
  return { value: { content, category } };
}
async function handleApi(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (path === "/api/health" && request.method === "GET") {
    return json({ ok: true, service: "ma-cloud-workspace", timestamp: now() });
  }
  if (!isAuthorized(request, env.MA_ADMIN_TOKEN)) return json({ error: "Unauthorized" }, 401);

  if (path === "/api/workforce/tasks" && request.method === "GET") {
    if (env.MA_WORKFORCE_ENABLED !== "true") return json({ error: "Workforce is not enabled" }, 503);
    const queue = new D1TaskQueue(env.DB);
    const status = url.searchParams.get("status") || null;
    const tasks = await queue.list({ status, limit: 100 });
    return json({ tasks });
  }

  if (path === "/api/workforce/tasks" && request.method === "POST") {
    if (env.MA_WORKFORCE_ENABLED !== "true") return json({ error: "Workforce is not enabled" }, 503);
    if (!env.GROQ_API_KEY) return json({ error: "Model provider secret is not configured" }, 503);
    const parsed = await readJsonLimited(request);
    if (parsed.error) return json({ error: parsed.error }, parsed.status);
    const normalized = normalizeWorkforceTask(parsed.body, request.headers.get("idempotency-key") || "");
    if (normalized.error) return json({ error: normalized.error }, 400);
    const { queue } = await createCloudWorkforce(env);
    const taskId = normalized.value.idempotencyKey
      ? await idempotentTaskId(normalized.value.idempotencyKey, env.MA_ADMIN_TOKEN)
      : uuid();
    let item;
    try {
      item = await queue.enqueue({ taskId, worker: normalized.value.worker, task: normalized.value.task });
    } catch (error) {
      if (error?.code === "IDEMPOTENCY_CONFLICT") return json({ error: error.message }, 409);
      throw error;
    }
    if (!item.idempotentReplay) {
      await recordEvent(env, "workforce.task.queued", JSON.stringify({ taskId, worker: normalized.value.worker }));
    }
    return json({ task: item }, item.idempotentReplay ? 200 : 202);
  }

  if (path === "/api/tasks" && request.method === "GET") {
    const result = await env.DB.prepare(
      "SELECT id, title, description, status, payload_json, result_json, attempt_count, max_attempts, last_error, created_at, updated_at FROM tasks ORDER BY created_at DESC LIMIT 100"
    ).all();
    return json({ tasks: result.results || [] });
  }

  if (path === "/api/tasks" && request.method === "POST") {
    const parsed = await readJsonLimited(request);
    if (parsed.error) return json({ error: parsed.error }, parsed.status);
    const body = parsed.body;

    const normalized = normalizeTaskRequest(body, request.headers.get("idempotency-key") || "");
    if (normalized.error) return json({ error: normalized.error }, 400);
    const input = normalized.value;

    const existing = await findByIdempotencyKey(env.DB, input.idempotencyKey);
    if (existing) return idempotencyResponse(existing, input);

    const timestamp = now();
    const taskId = uuid();
    try {
      await env.DB.prepare(
        "INSERT INTO tasks (id, title, description, status, created_at, updated_at, idempotency_key, payload_json, max_attempts) VALUES (?, ?, ?, 'queued', ?, ?, ?, ?, 5)"
      ).bind(taskId, input.title, input.description, timestamp, timestamp, input.idempotencyKey, JSON.stringify(input.payload)).run();
    } catch (error) {
      // A concurrent request may win the unique idempotency-key index.
      const raced = await findByIdempotencyKey(env.DB, input.idempotencyKey);
      if (raced) return idempotencyResponse(raced, input);
      throw error;
    }
    await recordEvent(env, "task.queued", JSON.stringify({ taskId, type: input.type }));
    return json({
      task: {
        id: taskId, title: input.title, description: input.description,
        status: "queued", payload_json: JSON.stringify(input.payload), created_at: timestamp
      },
      idempotent_replay: false
    }, 201);
  }

  if (path === "/api/memory" && request.method === "GET") {
    const result = await env.DB.prepare(
      "SELECT id, category, content, created_at FROM memory ORDER BY created_at DESC LIMIT 100"
    ).all();
    return json({ memory: result.results || [] });
  }
  if (path === "/api/memory" && request.method === "POST") {
    const parsed = await readJsonLimited(request);
    if (parsed.error) return json({ error: parsed.error }, parsed.status);
    const normalized = normalizeMemoryRequest(parsed.body);
    if (normalized.error) return json({ error: normalized.error }, normalized.status);
    const { content, category } = normalized.value;
    const memoryId = uuid();
    const timestamp = now();
    await env.DB.prepare(
      "INSERT INTO memory (id, category, content, created_at) VALUES (?, ?, ?, ?)"
    ).bind(memoryId, category, content, timestamp).run();
    await recordEvent(env, "memory.saved", memoryId);
    return json({ memory: { id: memoryId, category, content, created_at: timestamp } }, 201);
  }
  return json({ error: "Not found" }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    try { return await handleApi(request, env); }
    catch (error) {
      console.error("MA Cloud API error", error);
      return json({ error: "Internal server error" }, 500);
    }
  },
  async scheduled(controller, env, ctx) {
    ctx.waitUntil((async () => {
      await recordEvent(env, "scheduler.heartbeat", controller.cron);
      if (env.MA_WORKFORCE_ENABLED !== "true") return;
      if (!env.GROQ_API_KEY) {
        await recordEvent(env, "workforce.skipped", "Groq API secret is not configured");
        return;
      }
      const { queue, workforce } = await createCloudWorkforce(env);
      const runners = Array.from({ length: 3 }, () =>
        new D1WorkforceRunner({ queue, workforce, owner: uuid(), leaseMs: 240000 })
      );
      const results = await Promise.all(runners.map((runner) => runner.runOne()));
      await recordEvent(env, "workforce.batch", JSON.stringify(results.map((result) => ({
        status: result.status, taskId: result.taskId ?? null
      }))));
    })().catch(async (error) => {
      console.error("MA Workforce scheduled run failed", error);
      try { await recordEvent(env, "workforce.error", String(error?.message ?? error)); } catch {}
    }));
  }
};
