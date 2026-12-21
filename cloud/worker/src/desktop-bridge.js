const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});
const isoNow = () => new Date().toISOString();
const uuid = () => crypto.randomUUID();
const semanticTools = new Set([
  "windows_list_windows", "windows_snapshot", "windows_focus",
  "windows_click", "windows_type", "windows_fill", "windows_get_text"
]);
const allowedTools = new Set(["desktop_observe", "desktop_act", "session_status", "session_resume", "session_stop", ...semanticTools]);
const maxPayloadBytes = 512 * 1024;

function validSemanticArgs(tool, args) {
  const keys = Object.keys(args);
  const only = (...allowed) => keys.every(key => allowed.includes(key));
  const boundedString = (value, max = 500) => typeof value === "string" && value.length > 0 && value.length <= max && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value);
  switch (tool) {
    case "windows_list_windows": return keys.length === 0;
    case "windows_snapshot": return only("handle") && (args.handle === undefined || boundedString(args.handle, 32));
    case "windows_focus": return only("handle", "title") &&
      ((boundedString(args.handle, 32) && args.title === undefined) || (boundedString(args.title, 160) && args.handle === undefined));
    case "windows_click": return only("ref") && boundedString(args.ref, 32);
    case "windows_get_text": return only("ref") && boundedString(args.ref, 32);
    case "windows_type": return only("ref", "text") && boundedString(args.ref, 32) &&
      typeof args.text === "string" && args.text.length <= 4000 && !args.text.includes("\u0000");
    case "windows_fill": return only("ref", "value") && boundedString(args.ref, 32) &&
      typeof args.value === "string" && args.value.length <= 4000 && !args.value.includes("\u0000");
    default: return false;
  }
}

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
  const hash = await sha256(match[1]);
  const row = await env.DB.prepare("SELECT id, status FROM desktop_bridge_devices WHERE token_hash = ?").bind(hash).first();
  if (!row || row.status !== "active") return null;
  const timestamp = isoNow(), staleBefore = new Date(Date.now() - 60_000).toISOString();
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
  const url = new URL(request.url), path = url.pathname;
  if (!path.startsWith("/api/desktop-bridge/")) return null;
  if (path === "/api/desktop-bridge/pair" && request.method === "POST") {
    const authorization = request.headers.get("authorization") || "";
    const legacyPairSecret = Boolean(env.MA_DESKTOP_PAIR_TOKEN && same(authorization, "Bearer " + env.MA_DESKTOP_PAIR_TOKEN));
    let body;
    try { body = await bodyJson(request); } catch { return json({ error: "INVALID_JSON_OR_TOO_LARGE" }, 400); }
    const name = typeof body.name === "string" ? body.name.trim().slice(0, 80) : "";
    if (!name) return json({ error: "DEVICE_NAME_REQUIRED" }, 400);
    const timestamp = isoNow();
    if (legacyPairSecret) {
      const claimed = await env.DB.prepare("UPDATE desktop_bridge_pairing_state SET consumed = 1, consumed_at = ? WHERE id = 1 AND consumed = 0 AND expires_at > ? RETURNING id").bind(timestamp, timestamp).first();
      if (!claimed) return json({ error: "PAIRING_TOKEN_EXPIRED_OR_USED" }, 410);
    } else {
      const match = /^Bearer (ma_pair_[0-9a-f]{32})$/i.exec(authorization);
      if (!match) return json({ error: "PAIRING_UNAUTHORIZED" }, 401);
      const claimed = await env.DB.prepare("UPDATE desktop_bridge_pairing_codes SET consumed_at = ? WHERE token_hash = ? AND consumed_at IS NULL AND expires_at > ? RETURNING id").bind(timestamp, await sha256(match[1]), timestamp).first();
      if (!claimed) return json({ error: "PAIRING_CODE_EXPIRED_OR_USED" }, 410);
    }
    const id = uuid(), token = "ma_desktop_" + id + "." + randomHex(32);
    await env.DB.prepare("INSERT INTO desktop_bridge_devices (id, name, token_hash, status, created_at, last_seen_at) VALUES (?, ?, ?, 'active', ?, NULL)").bind(id, name, await sha256(token), timestamp).run();
    await env.DB.prepare("INSERT INTO events (id, event_type, detail, created_at) VALUES (?, 'desktop_bridge.device.paired', ?, ?)").bind(uuid(), id + ":" + name, timestamp).run();
    return json({ device: { id, name, status: "active", created_at: timestamp }, token, warning: "Device token is shown once. Store it securely." }, 201);
  }

  const isAdmin = admin(request, env), isAgentPath = path.startsWith("/api/desktop-bridge/agent/");
  const device = isAgentPath ? await deviceIdentity(request, env) : null;
  if (isAgentPath && !device) return json({ error: "DEVICE_UNAUTHORIZED" }, 401);
  if (!isAgentPath && !isAdmin) return json({ error: "ADMIN_UNAUTHORIZED" }, 401);

  if (path === "/api/desktop-bridge/agent/observation" && request.method === "POST") {
    let body;
    try { body = await bodyJson(request); } catch { return json({ error: "INVALID_JSON_OR_TOO_LARGE" }, 400); }
    if (typeof body.commandId !== "string" || body.mimeType !== "image/jpeg" || typeof body.data !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(body.data) || body.data.length % 4 !== 0) return json({ error: "INVALID_OBSERVATION" }, 400);
    const byteLength = Math.floor(body.data.length * 3 / 4) - (body.data.endsWith("==") ? 2 : body.data.endsWith("=") ? 1 : 0);
    if (byteLength < 1 || byteLength > 286720) return json({ error: "IMAGE_TOO_LARGE" }, 413);
    const metadata = body.metadata && typeof body.metadata === "object" && !Array.isArray(body.metadata) ? body.metadata : {};
    const metadataJson = JSON.stringify(metadata);
    if (metadataJson.length > 12000) return json({ error: "OBSERVATION_METADATA_TOO_LARGE" }, 413);
    const command = await env.DB.prepare("SELECT id FROM desktop_bridge_commands WHERE id = ? AND device_id = ? AND status = 'running'").bind(body.commandId, device.id).first();
    if (!command) return json({ error: "COMMAND_NOT_FOUND_OR_NOT_RUNNING" }, 404);
    const id = uuid(), timestamp = isoNow();
    await env.DB.prepare("INSERT INTO desktop_bridge_observations (id, device_id, command_id, mime_type, image_base64, metadata_json, byte_length, created_at) VALUES (?, ?, ?, 'image/jpeg', ?, ?, ?, ?)").bind(id, device.id, body.commandId, body.data, metadataJson, byteLength, timestamp).run();
    await env.DB.prepare("DELETE FROM desktop_bridge_observations WHERE device_id = ? AND id <> ?").bind(device.id, id).run();
    await env.DB.prepare("INSERT INTO events (id, event_type, detail, created_at) VALUES (?, 'desktop_bridge.observation.received', ?, ?)").bind(uuid(), id + ":" + byteLength, timestamp).run();
    return json({ ok: true, observation: { id, mimeType: "image/jpeg", byteLength, createdAt: timestamp, metadata } }, 201);
  }
  if (path === "/api/desktop-bridge/observations/latest" && request.method === "GET") {
    const deviceId = url.searchParams.get("deviceId");
    if (!deviceId) return json({ error: "DEVICE_ID_REQUIRED" }, 400);
    const observation = await env.DB.prepare("SELECT id, mime_type, image_base64, metadata_json, byte_length, created_at FROM desktop_bridge_observations WHERE device_id = ? ORDER BY created_at DESC LIMIT 1").bind(deviceId).first();
    if (!observation) return json({ error: "OBSERVATION_NOT_FOUND" }, 404);
    if (Date.now() - Date.parse(observation.created_at) > 15 * 60_000) {
      await env.DB.prepare("DELETE FROM desktop_bridge_observations WHERE id = ?").bind(observation.id).run();
      return json({ error: "OBSERVATION_EXPIRED" }, 410);
    }
    return json({ observation: { id: observation.id, mimeType: observation.mime_type, byteLength: observation.byte_length, createdAt: observation.created_at, metadata: JSON.parse(observation.metadata_json), data: observation.image_base64 } });
  }
  const imageRoute = path.match(/^\/api\/desktop-bridge\/observations\/([0-9a-f-]{36})\/image$/i);
  if (imageRoute && request.method === "GET") {
    const observation = await env.DB.prepare("SELECT id, mime_type, image_base64, created_at FROM desktop_bridge_observations WHERE id = ?").bind(imageRoute[1]).first();
    if (!observation) return json({ error: "OBSERVATION_NOT_FOUND" }, 404);
    if (Date.now() - Date.parse(observation.created_at) > 15 * 60_000) {
      await env.DB.prepare("DELETE FROM desktop_bridge_observations WHERE id = ?").bind(observation.id).run();
      return json({ error: "OBSERVATION_EXPIRED" }, 410);
    }
    return new Response(Uint8Array.from(atob(observation.image_base64), char => char.charCodeAt(0)), { headers: { "content-type": observation.mime_type, "cache-control": "private, no-store", "x-observation-id": observation.id } });
  }
  if (path === "/api/desktop-bridge/devices" && request.method === "GET") {
    const rows = await env.DB.prepare("SELECT id, name, status, created_at, last_seen_at FROM desktop_bridge_devices ORDER BY created_at DESC LIMIT 50").all();
    return json({ devices: rows.results || [] });
  }
  if (path === "/api/desktop-bridge/devices" && request.method === "POST") {
    let body;
    try { body = await bodyJson(request); } catch { return json({ error: "INVALID_JSON_OR_TOO_LARGE" }, 400); }
    const name = typeof body.name === "string" ? body.name.trim().slice(0, 80) : "";
    if (!name) return json({ error: "DEVICE_NAME_REQUIRED" }, 400);
    const id = uuid(), token = "ma_desktop_" + id + "." + randomHex(32), timestamp = isoNow();
    await env.DB.prepare("INSERT INTO desktop_bridge_devices (id, name, token_hash, status, created_at, last_seen_at) VALUES (?, ?, ?, 'active', ?, NULL)").bind(id, name, await sha256(token), timestamp).run();
    await env.DB.prepare("INSERT INTO events (id, event_type, detail, created_at) VALUES (?, 'desktop_bridge.device.created', ?, ?)").bind(uuid(), id + ":" + name, timestamp).run();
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
    const deviceId = typeof body.deviceId === "string" ? body.deviceId : "", tool = typeof body.tool === "string" ? body.tool : "";
    const args = body.arguments && typeof body.arguments === "object" && !Array.isArray(body.arguments) ? body.arguments : null;
    if (!deviceId || !allowedTools.has(tool) || !args || (semanticTools.has(tool) && !validSemanticArgs(tool, args))) return json({ error: "INVALID_COMMAND" }, 400);
    const target = await env.DB.prepare("SELECT id FROM desktop_bridge_devices WHERE id = ? AND status = 'active'").bind(deviceId).first();
    if (!target) return json({ error: "DEVICE_NOT_FOUND_OR_REVOKED" }, 404);
    const commandId = uuid(), timestamp = isoNow();
    await env.DB.prepare("INSERT INTO desktop_bridge_commands (id, device_id, tool_name, arguments_json, status, created_at, expires_at) VALUES (?, ?, ?, ?, 'queued', ?, ?)").bind(commandId, deviceId, tool, JSON.stringify(args), timestamp, new Date(Date.now() + 120_000).toISOString()).run();
    await env.DB.prepare("INSERT INTO events (id, event_type, detail, created_at) VALUES (?, 'desktop_bridge.command.queued', ?, ?)").bind(uuid(), commandId + ":" + tool, timestamp).run();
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
    await env.DB.prepare("UPDATE desktop_bridge_commands SET status = 'expired', completed_at = ? WHERE device_id = ? AND status = 'queued' AND expires_at <= ?").bind(timestamp, device.id, timestamp).run();
    const staleRunningBefore = new Date(Date.now() - 5 * 60_000).toISOString();
    await env.DB.prepare("UPDATE desktop_bridge_commands SET status = 'expired', completed_at = ? WHERE device_id = ? AND status = 'running' AND started_at <= ?").bind(timestamp, device.id, staleRunningBefore).run();
    const next = await env.DB.prepare("SELECT id, tool_name, arguments_json FROM desktop_bridge_commands WHERE device_id = ? AND status = 'queued' AND expires_at > ? ORDER BY created_at ASC LIMIT 1").bind(device.id, timestamp).first();
    if (!next) return json({ command: null });
    const claimed = await env.DB.prepare("UPDATE desktop_bridge_commands SET status = 'running', started_at = ? WHERE id = ? AND status = 'queued'").bind(timestamp, next.id).run();
    if (!claimed?.meta?.changes) return json({ command: null });
    return json({ command: { id: next.id, tool: next.tool_name, arguments: JSON.parse(next.arguments_json) } });
  }
  if (path === "/api/desktop-bridge/agent/result" && request.method === "POST") {
    let body;
    try { body = await bodyJson(request); } catch { return json({ error: "INVALID_JSON_OR_TOO_LARGE" }, 400); }
    if (typeof body.id !== "string" || !["completed", "failed"].includes(body.status)) return json({ error: "INVALID_RESULT" }, 400);
    const rawResult = JSON.stringify(body.result ?? null), resultJson = rawResult.length <= 450000 ? rawResult : JSON.stringify({ truncated: true, preview: rawResult.slice(0, 400000) });
    const timestamp = isoNow();
    const saved = await env.DB.prepare("UPDATE desktop_bridge_commands SET status = ?, result_json = ?, completed_at = ? WHERE id = ? AND device_id = ? AND status = 'running'").bind(body.status, resultJson, timestamp, body.id, device.id).run();
    if (!saved?.meta?.changes) return json({ error: "COMMAND_NOT_FOUND_OR_NOT_RUNNING" }, 404);
    await env.DB.prepare("INSERT INTO events (id, event_type, detail, created_at) VALUES (?, ?, ?, ?)").bind(uuid(), "desktop_bridge.command." + body.status, body.id, timestamp).run();
    return json({ ok: true });
  }
  return json({ error: "NOT_FOUND" }, 404);
}
