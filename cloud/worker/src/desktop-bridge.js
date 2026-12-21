const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});
const isoNow = () => new Date().toISOString();
const uuid = () => crypto.randomUUID();
const allowedTools = new Set(["desktop_observe", "desktop_act", "session_status", "session_resume", "session_stop"]);
const maxPayloadBytes = 512 * 1024;

async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, "0")).join("");
}
function same(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let out = 0;
  for (let i = 0; i < a.length; i++) out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return out === 0;
}
function admin(request, env) {
  return Boolean(env.MA_ADMIN_TOKEN && same(request.headers.get("authorization") || "", "Bearer " + env.MA_ADMIN_TOKEN));
}
async function deviceIdentity(request, env) {
  const raw = request.headers.get("authorization") || "";
  const match = /^Bearer (ma_desktop_[0-9a-f-]{36}\.[0-9a-f]{64})$/i.exec(raw);
  if (!match) return null;
  const token = match[1];
  const hash = await sha256(token);
  const row = await env.DB.prepare("SELECT id, status FROM desktop_bridge_devices WHERE token_hash = ?").bind(hash).first();
  if (!row || row.status !== "active") return null;
  const timestamp = isoNow();
  const staleBefore = new Date(Date.now() - 60_000).toISOString();
  await env.DB.prepare("UPDATE desktop_bridge_devices SET last_seen_at = ? WHERE id = ? AND (last_seen_at IS NULL OR last_seen_at < ?)").bind(timestamp, row.id, staleBefore).run();
  return row;
}
async function bodyJson(request) {
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > maxPayloadBytes) throw new Error("PAYLOAD_TOO_LARGE");
  return JSON.parse(raw);
}
function randomHex(bytes = 32) {
  const data = new Uint8Array(bytes);
  crypto.getRandomValues(data);
  return [...data].map(x => x.toString(16).padStart(2, "0")).join("");
}

export async function handleDesktopBridge(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (!path.startsWith("/api/desktop-bridge/")) return null;

  if (path === "/api/desktop-bridge/pair" && request.method === "POST") {
    if (!env.MA_DESKTOP_PAIR_TOKEN) return json({ error: "PAIRING_NOT_CONFIGURED" }, 503);
    if (!same(request.headers.get("authorization") || "", "Bearer " + env.MA_DESKTOP_PAIR_TOKEN)) {
      return json({ error: "PAIRING_UNAUTHORIZED" }, 401);
    }
    let body;
    try { body = await bodyJson(request); } catch { return json({ error: "INVALID_JSON_OR_TOO_LARGE" }, 400); }
    const name = typeof body.name === "string" ? body.name.trim().slice(0, 80) : "";
    if (!name) return json({ error: "DEVICE_NAME_REQUIRED" }, 400);
    const pairing = await env.DB.prepare("SELECT consumed FROM desktop_bridge_pairing_state WHERE id = 1").first();
    if (!pairing || pairing.consumed !== 0 || !pairing.expires_at || pairing.expires_at <= isoNow()) return json({ error: "PAIRING_TOKEN_EXPIRED_OR_USED" }, 410);
    const claimed = await env.DB.prepare("UPDATE desktop_bridge_pairing_state SET consumed = 1, consumed_at = ? WHERE id = 1 AND consumed = 0")
      .bind(isoNow()).run();
    if (!claimed?.meta?.changes) return json({ error: "PAIRING_TOKEN_ALREADY_USED" }, 410);
    const id = uuid();
    const token = "ma_desktop_" + id + "." + randomHex(32);
    const timestamp = isoNow();
    await env.DB.prepare("INSERT INTO desktop_bridge_devices (id, name, token_hash, status, created_at, last_seen_at) VALUES (?, ?, ?, 'active', ?, NULL)")
      .bind(id, name, await sha256(token), timestamp).run();
    await env.DB.prepare("INSERT INTO events (id, event_type, detail, created_at) VALUES (?, 'desktop_bridge.device.paired', ?, ?)")
      .bind(uuid(), id + ":" + name, timestamp).run();
    return json({ device: { id, name, status: "active", created_at: timestamp }, token, warning: "Device token is shown once. Store it securely." }, 201);
  }

  const isAdmin = admin(request, env);
  const isAgentPath = path.startsWith("/api/desktop-bridge/agent/");
  const device = isAgentPath ? await deviceIdentity(request, env) : null;
  if (isAgentPath && !device) return json({ error: "DEVICE_UNAUTHORIZED" }, 401);
  if (!isAgentPath && !isAdmin) return json({ error: "ADMIN_UNAUTHORIZED" }, 401);

  if (path === "/api/desktop-bridge/devices" && request.method === "GET") {
    const rows = await env.DB.prepare("SELECT id, name, status, created_at, last_seen_at FROM desktop_bridge_devices ORDER BY created_at DESC LIMIT 50").all();
    return json({ devices: rows.results || [] });
  }
  if (path === "/api/desktop-bridge/devices" && request.method === "POST") {
    let body;
    try { body = await bodyJson(request); } catch { return json({ error: "INVALID_JSON_OR_TOO_LARGE" }, 400); }
    const name = typeof body.name === "string" ? body.name.trim().slice(0, 80) : "";
    if (!name) return json({ error: "DEVICE_NAME_REQUIRED" }, 400);
    const id = uuid();
    const token = "ma_desktop_" + id + "." + randomHex(32);
    const tokenHash = await sha256(token);
    const timestamp = isoNow();
    await env.DB.prepare("INSERT INTO desktop_bridge_devices (id, name, token_hash, status, created_at, last_seen_at) VALUES (?, ?, ?, 'active', ?, NULL)")
      .bind(id, name, tokenHash, timestamp).run();
    await env.DB.prepare("INSERT INTO events (id, event_type, detail, created_at) VALUES (?, 'desktop_bridge.device.created', ?, ?)")
      .bind(uuid(), id + ":" + name, timestamp).run();
    return json({ device: { id, name, status: "active", created_at: timestamp }, token, warning: "Copy this token now. It is never shown again." }, 201);
  }
  const revoke = path.match(/^\/api\/desktop-bridge\/devices\/([0-9a-f-]{36})\/revoke$/i);
  if (revoke && request.method === "POST") {
    const result = await env.DB.prepare("UPDATE desktop_bridge_devices SET status = 'revoked' WHERE id = ? AND status = 'active'").bind(revoke[1]).run();
    return json({ revoked: Boolean(result?.meta?.changes) });
  }
  if (path === "/api/desktop-bridge/commands" && request.method === "POST") {
    let body;
    try { body = await bodyJson(request); } catch { return json({ error: "INVALID_JSON_OR_TOO_LARGE" }, 400); }
    const deviceId = typeof body.deviceId === "string" ? body.deviceId : "";
    const tool = typeof body.tool === "string" ? body.tool : "";
    const args = body.arguments && typeof body.arguments === "object" && !Array.isArray(body.arguments) ? body.arguments : null;
    if (!deviceId || !allowedTools.has(tool) || !args) return json({ error: "INVALID_COMMAND" }, 400);
    const target = await env.DB.prepare("SELECT id FROM desktop_bridge_devices WHERE id = ? AND status = 'active'").bind(deviceId).first();
    if (!target) return json({ error: "DEVICE_NOT_FOUND_OR_REVOKED" }, 404);
    const commandId = uuid(), timestamp = isoNow();
    await env.DB.prepare("INSERT INTO desktop_bridge_commands (id, device_id, tool_name, arguments_json, status, created_at, expires_at) VALUES (?, ?, ?, ?, 'queued', ?, ?)")
      .bind(commandId, deviceId, tool, JSON.stringify(args), timestamp, new Date(Date.now() + 120_000).toISOString()).run();
    await env.DB.prepare("INSERT INTO events (id, event_type, detail, created_at) VALUES (?, 'desktop_bridge.command.queued', ?, ?)")
      .bind(uuid(), commandId + ":" + tool, timestamp).run();
    return json({ command: { id: commandId, deviceId, tool, status: "queued", createdAt: timestamp } }, 201);
  }
  if (path === "/api/desktop-bridge/commands" && request.method === "GET") {
    const deviceId = url.searchParams.get("deviceId");
    const rows = deviceId
      ? await env.DB.prepare("SELECT id, device_id, tool_name, status, created_at, completed_at, result_json FROM desktop_bridge_commands WHERE device_id = ? ORDER BY created_at DESC LIMIT 50").bind(deviceId).all()
      : await env.DB.prepare("SELECT id, device_id, tool_name, status, created_at, completed_at, result_json FROM desktop_bridge_commands ORDER BY created_at DESC LIMIT 50").all();
    return json({ commands: rows.results || [] });
  }
  if (path === "/api/desktop-bridge/agent/next" && request.method === "GET") {
    const timestamp = isoNow();
    await env.DB.prepare("UPDATE desktop_bridge_commands SET status = 'expired', completed_at = ? WHERE device_id = ? AND status = 'queued' AND expires_at <= ?")
      .bind(timestamp, device.id, timestamp).run();
    const staleRunningBefore = new Date(Date.now() - 5 * 60_000).toISOString();
    await env.DB.prepare("UPDATE desktop_bridge_commands SET status = 'expired', completed_at = ? WHERE device_id = ? AND status = 'running' AND started_at <= ?")
      .bind(timestamp, device.id, staleRunningBefore).run();
    const next = await env.DB.prepare("SELECT id, tool_name, arguments_json FROM desktop_bridge_commands WHERE device_id = ? AND status = 'queued' AND expires_at > ? ORDER BY created_at ASC LIMIT 1")
      .bind(device.id, timestamp).first();
    if (!next) return json({ command: null });
    const claimed = await env.DB.prepare("UPDATE desktop_bridge_commands SET status = 'running', started_at = ? WHERE id = ? AND status = 'queued'")
      .bind(timestamp, next.id).run();
    if (!claimed?.meta?.changes) return json({ command: null });
    return json({ command: { id: next.id, tool: next.tool_name, arguments: JSON.parse(next.arguments_json) } });
  }
  if (path === "/api/desktop-bridge/agent/result" && request.method === "POST") {
    let body;
    try { body = await bodyJson(request); } catch { return json({ error: "INVALID_JSON_OR_TOO_LARGE" }, 400); }
    if (typeof body.id !== "string" || !["completed", "failed"].includes(body.status)) return json({ error: "INVALID_RESULT" }, 400);
    const rawResult = JSON.stringify(body.result ?? null);
    const resultJson = rawResult.length <= 450000 ? rawResult : JSON.stringify({ truncated: true, preview: rawResult.slice(0, 400000) });
    const timestamp = isoNow();
    const saved = await env.DB.prepare("UPDATE desktop_bridge_commands SET status = ?, result_json = ?, completed_at = ? WHERE id = ? AND device_id = ? AND status = 'running'")
      .bind(body.status, resultJson, timestamp, body.id, device.id).run();
    if (!saved?.meta?.changes) return json({ error: "COMMAND_NOT_FOUND_OR_NOT_RUNNING" }, 404);
    await env.DB.prepare("INSERT INTO events (id, event_type, detail, created_at) VALUES (?, ?, ?, ?)")
      .bind(uuid(), "desktop_bridge.command." + body.status, body.id, timestamp).run();
    return json({ ok: true });
  }
  return json({ error: "NOT_FOUND" }, 404);
}
