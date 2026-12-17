import { D1TaskQueue } from "../../src/d1-task-queue.js";
import { CloudSkillRegistry } from "ma-ai-skill-registry/cloud";
import { R2SkillStorage } from "ma-ai-skill-registry/r2-storage";
import { sha256Hex } from "../../src/json.js";
import { D1WorkforceRunner } from "../../src/d1-workforce-runner.js";
import { createCloudWorkforce, normalizeWorkforceTask } from "./workforce.js";
import { D1SkillSecurityStore } from "../../src/d1-skill-security-store.js";

const MAX_BODY_BYTES = 16 * 1024;
const MAX_SKILL_BODY_BYTES = 6 * 1024 * 1024;

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});
const now = () => new Date().toISOString();
const uuid = () => crypto.randomUUID();
async function idempotentTaskId(key) {
  return "idem-" + await sha256Hex(key);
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

async function recordEvent(env, type, detail = "") {
  await env.DB.prepare(
    "INSERT INTO events (id, event_type, detail, created_at) VALUES (?, ?, ?, ?)"
  ).bind(uuid(), type, String(detail).slice(0, 2000), now()).run();
}

async function readJsonLimited(request, maxBytes = MAX_BODY_BYTES) {
  const reader = request.body?.getReader();
  if (!reader) return { error: "Invalid JSON", status: 400 };
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) { await reader.cancel(); return { error: "Request body too large", status: 413 }; }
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

  if (path === "/api/skills" && (request.method === "GET" || request.method === "POST")) {
    if (env.MA_SKILL_REGISTRY_ENABLED !== "true") return json({ error: "Skill Registry is not enabled" }, 503);
    if (!env.SKILLS) return json({ error: "Skill object storage binding is not configured" }, 503);
    const registry = new CloudSkillRegistry(new R2SkillStorage(env.SKILLS));
    if (request.method === "GET") return json({ skills: await registry.list() });
    const parsed = await readJsonLimited(request, MAX_SKILL_BODY_BYTES);
    if (parsed.error) return json({ error: parsed.error }, parsed.status);
    try {
      const installed = await registry.install(parsed.body);
      await recordEvent(env, "skill.installed", JSON.stringify({ id: installed.id, digest: installed.digest }));
      return json({ skill: installed }, 201);
    } catch (error) {
      return json({ error: String(error?.message ?? error).slice(0, 1000) }, 400);
    }
  }

  const skillParts = path.split("/");
  const skillId = skillParts.length === 5 && skillParts[1] === "api" && skillParts[2] === "skills" && /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(skillParts[3]) ? skillParts[3] : null;
  const action = skillId ? skillParts[4] : null;
  if (skillId && action === "security" && request.method === "GET") {
    if (!env.DB) return json({ error: "D1 binding is unavailable" }, 503);
    const securityStore = new D1SkillSecurityStore(env.DB);
    return json({ security: await securityStore.get(skillId) });
  }

  if (skillId && (action === "enable" || action === "disable" || action === "quarantine") && request.method === "POST") {
    if (env.MA_SKILL_REGISTRY_ENABLED !== "true") return json({ error: "Skill Registry is not enabled" }, 503);
    if (!env.SKILLS) return json({ error: "Skill object storage binding is not configured" }, 503);
    const registry = new CloudSkillRegistry(new R2SkillStorage(env.SKILLS));
    if (action === "quarantine") {
      if (!env.DB) return json({ error: "D1 binding is unavailable" }, 503);
      const securityStore = new D1SkillSecurityStore(env.DB);
      try {
        const parsed = await readJsonLimited(request);
        if (parsed.error) return json({ error: parsed.error }, parsed.status);
        const reason = typeof parsed.body?.reason === "string" ? parsed.body.reason.slice(0, 500) : "Administrator-requested Skill quarantine";
        const state = await securityStore.quarantine(skillId, reason);
        await registry.disable(skillId);
        await recordEvent(env, "skill.quarantined", JSON.stringify({ id: skillId, reason }));
        return json({ security: state, skill: { id: skillId, enabled: false } });
      } catch (error) {
        return json({ error: String(error?.message ?? error).slice(0, 1000) }, 400);
      }
    }
    if (action === "disable") {
      try {
        const result = await registry.disable(skillId);
        await recordEvent(env, "skill.disabled", skillId);
        return json({ skill: result });
      } catch (error) {
        return json({ error: String(error?.message ?? error).slice(0, 1000) }, 404);
      }
    }
    const parsed = await readJsonLimited(request);
    if (parsed.error) return json({ error: parsed.error }, parsed.status);
    try {
      const result = await registry.enable(skillId, {
        trust: parsed.body?.trust === true,
        expectedDigest: parsed.body?.expectedDigest,
        acceptFindings: parsed.body?.acceptFindings === true
      });
      await recordEvent(env, "skill.enabled", JSON.stringify({ id: skillId, digest: result.digest }));
      return json({ skill: result });
    } catch (error) {
      return json({ error: String(error?.message ?? error).slice(0, 1000) }, 400);
    }
  }

  const cancelTaskMatch = path.match(/^\\/api\\/workforce\\/tasks\\/([A-Za-z0-9._:-]{1,128})\\/cancel$/);
  if (cancelTaskMatch && request.method === "POST") {
    if (env.MA_WORKFORCE_ENABLED !== "true") return json({ error: "Workforce is not enabled" }, 503);
    const queue = new D1TaskQueue(env.DB);
    const outcome = await queue.cancel(cancelTaskMatch[1]);
    if (!outcome.task) return json({ error: "Task not found" }, 404);
    if (outcome.cancelled) {
      await recordEvent(env, "workforce.task.cancelled", JSON.stringify({ taskId: cancelTaskMatch[1] }));
      return json({ task: { taskId: outcome.task.taskId, status: outcome.task.status } });
    }
    return json({
      error: "Task is already terminal or has a durable completed result",
      task: { taskId: outcome.task.taskId, status: outcome.task.status }
    }, 409);
  }

  if (path === "/api/workforce/tasks" && request.method === "GET") {
    if (env.MA_WORKFORCE_ENABLED !== "true") return json({ error: "Workforce is not enabled" }, 503);
    const queue = new D1TaskQueue(env.DB);
    const status = url.searchParams.get("status") || null;
    const tasks = await queue.list({ status, limit: 100 });
    return json({ tasks });
  }

  if (path === "/api/workforce/tasks" && request.method === "POST") {
    if (env.MA_WORKFORCE_ENABLED !== "true") return json({ error: "Workforce is not enabled" }, 503);
    const parsed = await readJsonLimited(request);
    if (parsed.error) return json({ error: parsed.error }, parsed.status);
    const normalized = normalizeWorkforceTask(parsed.body, request.headers.get("idempotency-key") || "");
    if (normalized.error) return json({ error: normalized.error }, 400);
    if (normalized.value.task.skillIds.length) {
      if (env.MA_SKILL_REGISTRY_ENABLED !== "true" || !env.SKILLS) {
        return json({ error: "Requested Skills are unavailable because the cloud Skill Registry is disabled" }, 503);
      }
      const registry = new CloudSkillRegistry(new R2SkillStorage(env.SKILLS));
      try {
        for (const id of normalized.value.task.skillIds) await registry.loadEnabled(id, { maxEntryBytes: 8192 });
      } catch (error) {
        return json({ error: String(error?.message ?? error).slice(0, 500) }, 400);
      }
    }
    // Enqueueing is storage-only; do not initialize model adapters or write worker profiles here.
    // The scheduled runner registers specialists when it is ready to process queued work.
    const queue = new D1TaskQueue(env.DB);
    const taskId = normalized.value.idempotencyKey
      ? await idempotentTaskId(normalized.value.idempotencyKey)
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
      "SELECT id, title, description, status, created_at, updated_at FROM tasks ORDER BY created_at DESC LIMIT 100"
    ).all();
    return json({ tasks: result.results || [] });
  }

  if (path === "/api/tasks" && request.method === "POST") {
    const parsed = await readJsonLimited(request);
    if (parsed.error) return json({ error: parsed.error }, parsed.status);
    const body = parsed.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) return json({ error: "Request body must be a JSON object" }, 400);
    const title = typeof body.title === "string" ? body.title.trim().slice(0, 200) : "";
    const description = typeof body.description === "string" ? body.description.trim().slice(0, 5000) : "";
    if (!title) return json({ error: "A task title is required" }, 400);
    const timestamp = now();
    const taskId = uuid();
    await env.DB.prepare(
      "INSERT INTO tasks (id, title, description, status, created_at, updated_at) VALUES (?, ?, ?, 'queued', ?, ?)"
    ).bind(taskId, title, description, timestamp, timestamp).run();
    await recordEvent(env, "task.queued", taskId);
    return json({ task: { id: taskId, title, description, status: "queued", created_at: timestamp } }, 201);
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
      // One expiry sweep is enough for this batch; avoid repeating two D1 updates per runner.
      await queue.recoverExpired();
      const runners = Array.from({ length: 3 }, () =>
        new D1WorkforceRunner({
          queue, workforce, owner: uuid(), leaseMs: 240000,
          recoverExpiredBeforeClaim: false
        })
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
