import { evaluateCapability } from "./eligibility.js";

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });

const now = () => new Date().toISOString();
const id = () => crypto.randomUUID();

function authorized(request, env) {
  const expected = env.MA_ADMIN_TOKEN;
  const supplied = request.headers.get("authorization") || "";
  return Boolean(expected && supplied === `Bearer ${expected}`);
}

function configuredList(value) {
  return typeof value === "string"
    ? value.split(",").map((item) => item.trim()).filter(Boolean)
    : [];
}

async function recordEvent(env, type, detail = "") {
  await env.DB.prepare(
    "INSERT INTO events (id, event_type, detail, created_at) VALUES (?, ?, ?, ?)"
  ).bind(id(), type, detail, now()).run();
}

async function evaluateAndStoreCapability(request, env) {
  let body;
  try { body = await request.json(); } catch { return json({ error: "Invalid JSON" }, 400); }

  let assessment;
  try {
    assessment = evaluateCapability(body, {
      maxMonthlyCostUsd: 0,
      cloudOnly: true,
      connectedServices: configuredList(env.MA_CONNECTED_SERVICES),
      availablePermissions: configuredList(env.MA_AVAILABLE_PERMISSIONS),
    });
  } catch (error) {
    return json({ error: error.message || "Invalid capability" }, 400);
  }

  const sourceUrl = typeof body.source_url === "string" && body.source_url.startsWith("https://")
    ? body.source_url.slice(0, 500)
    : "";
  const kind = ["tool", "skill", "framework", "service"].includes(body.kind) ? body.kind : "tool";
  const metadata = {
    license: typeof body.license === "string" ? body.license.slice(0, 100) : "",
    cost_model: body.cost_model ?? "unknown",
    monthly_cost_usd: body.monthly_cost_usd ?? null,
    cloud_compatible: body.cloud_compatible ?? null,
    requires_payment_card: body.requires_payment_card === true,
    automatic_paid_overage: body.automatic_paid_overage === true,
    requires_pc: body.requires_pc === true || body.requires_local_pc === true,
    requires_self_hosted_runner: body.requires_self_hosted_runner === true,
    required_services: Array.isArray(body.required_services) ? body.required_services.slice(0, 30) : [],
    required_permissions: Array.isArray(body.required_permissions) ? body.required_permissions.slice(0, 30) : [],
  };
  const reviewId = id();
  const timestamp = now();
  const priority = Number.isInteger(body.priority) ? Math.max(1, Math.min(1000, body.priority)) : 100;

  const statements = [
    env.DB.prepare(
      "INSERT INTO capability_reviews (id, capability_id, name, source_url, kind, decision, reasons_json, metadata_json, evaluated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(reviewId, assessment.id, assessment.name, sourceUrl, kind, assessment.decision,
      JSON.stringify(assessment.reasons), JSON.stringify(metadata), timestamp),
    env.DB.prepare("DELETE FROM capability_queue WHERE capability_id = ?").bind(assessment.id),
  ];
  if (assessment.queue) {
    statements.push(env.DB.prepare(
      "INSERT INTO capability_queue (capability_id, review_id, priority, queued_at) VALUES (?, ?, ?, ?)"
    ).bind(assessment.id, reviewId, priority, timestamp));
  }
  await env.DB.batch(statements);
  await recordEvent(env, "capability.assessed." + assessment.decision, assessment.id);

  return json({ assessment, queued: assessment.queue }, assessment.queue ? 201 : 200);
}

async function handleApi(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;

  if (path === "/api/health" && request.method === "GET") {
    return json({ ok: true, service: "ma-cloud-workspace", timestamp: now() });
  }

  if (!authorized(request, env)) {
    return json({ error: "Unauthorized" }, 401);
  }

  if (path === "/api/tasks" && request.method === "GET") {
    const result = await env.DB.prepare(
      "SELECT id, title, description, status, created_at, updated_at FROM tasks ORDER BY created_at DESC LIMIT 100"
    ).all();
    return json({ tasks: result.results || [] });
  }

  if (path === "/api/tasks" && request.method === "POST") {
    let body;
    try { body = await request.json(); } catch { return json({ error: "Invalid JSON" }, 400); }
    const title = typeof body.title === "string" ? body.title.trim().slice(0, 200) : "";
    const description = typeof body.description === "string" ? body.description.slice(0, 5000) : "";
    if (!title) return json({ error: "A task title is required" }, 400);
    const timestamp = now();
    const taskId = id();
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
    let body;
    try { body = await request.json(); } catch { return json({ error: "Invalid JSON" }, 400); }
    const content = typeof body.content === "string" ? body.content.trim().slice(0, 10000) : "";
    const category = typeof body.category === "string" ? body.category.trim().slice(0, 80) : "general";
    if (!content) return json({ error: "Memory content is required" }, 400);
    const memoryId = id();
    const timestamp = now();
    await env.DB.prepare(
      "INSERT INTO memory (id, category, content, created_at) VALUES (?, ?, ?, ?)"
    ).bind(memoryId, category || "general", content, timestamp).run();
    await recordEvent(env, "memory.saved", memoryId);
    return json({ memory: { id: memoryId, category: category || "general", content, created_at: timestamp } }, 201);
  }

  if (path === "/api/capabilities/evaluate" && request.method === "POST") {
    return evaluateAndStoreCapability(request, env);
  }

  if (path === "/api/capabilities/queue" && request.method === "GET") {
    const result = await env.DB.prepare(
      "SELECT q.capability_id AS id, r.name, r.source_url, r.kind, q.priority, q.queued_at, r.evaluated_at, r.reasons_json, r.metadata_json FROM capability_queue q JOIN capability_reviews r ON r.id = q.review_id ORDER BY q.priority ASC, q.queued_at ASC LIMIT 100"
    ).all();
    return json({ queue: result.results || [] });
  }

  if (path === "/api/capabilities/reviews" && request.method === "GET") {
    const result = await env.DB.prepare(
      "SELECT id, capability_id, name, source_url, kind, decision, reasons_json, evaluated_at FROM capability_reviews ORDER BY evaluated_at DESC LIMIT 100"
    ).all();
    return json({ reviews: result.results || [] });
  }

  return json({ error: "Not found" }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      try { return await handleApi(request, env); }
      catch (error) {
        console.error("MA Cloud API error", error);
        return json({ error: "Internal server error" }, 500);
      }
    }
    return env.ASSETS.fetch(request);
  },

  async scheduled(controller, env, ctx) {
    ctx.waitUntil(recordEvent(env, "scheduler.heartbeat", controller.cron));
  }
};
