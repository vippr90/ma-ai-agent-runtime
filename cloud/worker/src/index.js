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

async function recordEvent(env, type, detail = "") {
  await env.DB.prepare(
    "INSERT INTO events (id, event_type, detail, created_at) VALUES (?, ?, ?, ?)"
  ).bind(id(), type, detail, now()).run();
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
