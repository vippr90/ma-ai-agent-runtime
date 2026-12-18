const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});
const now = () => new Date().toISOString();
const uuid = () => crypto.randomUUID();
const ACTIONS = new Set(["open_app", "tap", "swipe", "type_text", "back", "home"]);
const MAX_BODY_BYTES = 16 * 1024;

function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(v => v.toString(16).padStart(2, "0")).join("");
}
function randomHex(bytes = 32) {
  const data = new Uint8Array(bytes);
  crypto.getRandomValues(data);
  return [...data].map(v => v.toString(16).padStart(2, "0")).join("");
}
async function bodyJson(request) {
  const length = Number(request.headers.get("content-length") || 0);
  if (length > MAX_BODY_BYTES) throw new Error("BODY_TOO_LARGE");
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) throw new Error("BODY_TOO_LARGE");
  try { return JSON.parse(raw); } catch { throw new Error("INVALID_JSON"); }
}
function bearer(request) {
  const value = request.headers.get("authorization") || "";
  return value.startsWith("Bearer ") ? value.slice(7) : "";
}
function admin(request, env) {
  return Boolean(env.MA_PHONE_BRIDGE_ADMIN_TOKEN &&
    constantTimeEqual(bearer(request), env.MA_PHONE_BRIDGE_ADMIN_TOKEN));
}
async function deviceIdentity(request, env) {
  const token = bearer(request);
  const match = /^mpb_live_([0-9a-f-]{36})\.([0-9a-f]{64})$/i.exec(token);
  if (!match) return null;
  const row = await env.DB.prepare("SELECT id,token_hash,status FROM phone_devices WHERE id = ?").bind(match[1]).first();
  if (!row || row.status !== "active") return null;
  if (!constantTimeEqual(await sha256(token), row.token_hash)) return null;
  return { id: row.id };
}
async function event(env, type, deviceId = null, commandId = null, detail = "") {
  await env.DB.prepare(
    "INSERT INTO phone_bridge_events(id,device_id,command_id,event_type,detail,created_at) VALUES(?,?,?,?,?,?)"
  ).bind(uuid(), deviceId, commandId, type, String(detail).slice(0, 500), now()).run();
}
function validPoint(value) { return Number.isFinite(value) && value >= 0 && value <= 1; }
export function validateAction(action, payload) {
  if (!ACTIONS.has(action) || !payload || typeof payload !== "object" || Array.isArray(payload)) return "ACTION_NOT_ALLOWED";
  if (action === "open_app" && (typeof payload.packageName !== "string" || !/^[A-Za-z0-9_.]{3,180}$/.test(payload.packageName))) return "PACKAGE_NAME_INVALID";
  if (action === "tap" && (!validPoint(payload.x) || !validPoint(payload.y))) return "COORDINATES_INVALID";
  if (action === "swipe" && (![payload.x1, payload.y1, payload.x2, payload.y2].every(validPoint) ||
      !Number.isInteger(payload.durationMs) || payload.durationMs < 100 || payload.durationMs > 2000)) return "GESTURE_INVALID";
  if (action === "type_text" && (typeof payload.text !== "string" || !payload.text.length || payload.text.length > 500)) return "TEXT_INVALID";
  return null;
}
async function handle(request, env) {
  if (!env.DB || !env.MA_PHONE_BRIDGE_ADMIN_TOKEN || !env.MA_PHONE_BRIDGE_PAIRING_SECRET || !env.MA_PHONE_BRIDGE_APPROVAL_TOKEN) return json({ error: "SERVICE_NOT_CONFIGURED" }, 503);
  const path = new URL(request.url).pathname;
  if (request.method === "GET" && path === "/approval") {
    const page = `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><title>MA PhoneBridge approvals</title><style>body{font:16px system-ui;max-width:760px;margin:32px auto;padding:0 16px;background:#101820;color:#eef4f7}input,button{font:inherit;padding:12px;border-radius:8px;border:1px solid #52616b}input{width:100%;box-sizing:border-box;background:#182630;color:white;margin:8px 0}button{background:#d7e7f0;color:#10202a;cursor:pointer;margin:6px 0}.item{border:1px solid #52616b;border-radius:12px;padding:14px;margin:12px 0}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#182630;padding:10px;border-radius:8px}.muted{color:#aabac4}</style><h1>MA PhoneBridge</h1><p class="muted">Review each requested phone action before it is delivered. This page does not execute commands itself.</p><label>Human approval token</label><input id="token" type="password" autocomplete="off" placeholder="Paste approval token"><button id="load">Load pending requests</button><p id="status" class="muted"></p><main id="items"></main><script>
const token=document.getElementById('token'),status=document.getElementById('status'),items=document.getElementById('items');
token.value=sessionStorage.getItem('approvalToken')||'';
document.getElementById('load').onclick=load;
async function load(){const t=token.value.trim();if(!t){status.textContent='Enter the approval token first.';return;}sessionStorage.setItem('approvalToken',t);status.textContent='Loading…';items.replaceChildren();try{const r=await fetch('/v1/approvals/pending',{headers:{'x-ma-approval-token':t}});const d=await r.json();if(!r.ok)throw Error(d.error||'Request failed');status.textContent=d.commands.length?d.commands.length+' pending request(s)':'No pending requests.';for(const c of d.commands){const card=document.createElement('section');card.className='item';const h=document.createElement('h3');h.textContent=c.action+' — '+c.deviceName;const meta=document.createElement('p');meta.className='muted';meta.textContent='Expires: '+c.expiresAt;const pre=document.createElement('pre');pre.textContent=JSON.stringify(c.payload,null,2);const b=document.createElement('button');b.textContent='Approve this action';b.onclick=async()=>{if(!confirm('Approve '+c.action+' on '+c.deviceName+'?'))return;b.disabled=true;try{const a=await fetch('/v1/commands/'+encodeURIComponent(c.id)+'/approve',{method:'POST',headers:{'x-ma-approval-token':t}});const result=await a.json();if(!a.ok)throw Error(result.error||'Approval failed');card.remove();status.textContent='Approved. Refresh to see remaining requests.';}catch(e){status.textContent=e.message;b.disabled=false;}};card.append(h,meta,pre,b);items.append(card);}}catch(e){status.textContent=e.message;}}
</script></html>`;
    return new Response(page, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
  }
  if (request.method === "GET" && path === "/v1/health") {
    return json({ ok: true, service: "ma-phone-bridge", architecture: "cloud-first-adb-free", timestamp: now() });
  }
  if (request.method === "POST" && path === "/v1/devices/enroll") {
    if (!constantTimeEqual(request.headers.get("x-ma-pairing-secret") || "", env.MA_PHONE_BRIDGE_PAIRING_SECRET)) return json({ error: "PAIRING_DENIED" }, 401);
    let body;
    try { body = await bodyJson(request); } catch (e) { return json({ error: e.message }, 400); }
    const name = typeof body.name === "string" ? body.name.trim().slice(0, 80) : "";
    if (!name) return json({ error: "DEVICE_NAME_REQUIRED" }, 400);
    const deviceId = uuid(), token = "mpb_live_" + deviceId + "." + randomHex(), timestamp = now();
    await env.DB.prepare(
      "INSERT INTO phone_devices(id,name,platform,app_version,token_hash,status,created_at,updated_at) VALUES(?,?,?,?,?,'active',?,?)"
    ).bind(deviceId, name, "android", String(body.appVersion || "0.1.0").slice(0, 30), await sha256(token), timestamp, timestamp).run();
    await event(env, "device.enrolled", deviceId);
    return json({ deviceId, deviceToken: token, warning: "Copy this token now. It is shown only once." }, 201);
  }
  if (request.method === "GET" && path === "/v1/admin/devices") {
    if (!admin(request, env)) return json({ error: "UNAUTHORIZED" }, 401);
    const rows = await env.DB.prepare("SELECT id,name,platform,app_version,status,last_seen_at,created_at FROM phone_devices ORDER BY created_at DESC LIMIT 100").all();
    return json({ devices: rows.results || [] });
  }
  if (request.method === "POST" && path === "/v1/commands") {
    if (!admin(request, env)) return json({ error: "UNAUTHORIZED" }, 401);
    let body;
    try { body = await bodyJson(request); } catch (e) { return json({ error: e.message }, 400); }
    const action = typeof body.action === "string" ? body.action : "";
    const payload = body.payload && typeof body.payload === "object" ? body.payload : {};
    const invalid = validateAction(action, payload);
    if (invalid) return json({ error: invalid }, 400);
    const device = await env.DB.prepare("SELECT id,status FROM phone_devices WHERE id = ?").bind(body.deviceId).first();
    if (!device || device.status !== "active") return json({ error: "DEVICE_UNAVAILABLE" }, 404);
    const commandId = uuid(), timestamp = now();
    const ttl = Number.isInteger(body.ttlSeconds) ? Math.min(300, Math.max(30, body.ttlSeconds)) : 90;
    // Never trust a caller-supplied approved flag. Every command requires a separate approval call.
    const approved = false;
    const expiresAt = new Date(Date.now() + ttl * 1000).toISOString();
    await env.DB.prepare(
      "INSERT INTO phone_commands(id,device_id,action,payload_json,status,requested_by,approved_by,created_at,approved_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?)"
    ).bind(commandId, device.id, action, JSON.stringify(payload), approved ? "queued" : "awaiting_approval",
      "admin", approved ? "admin" : null, timestamp, approved ? timestamp : null, expiresAt).run();
    await event(env, approved ? "command.queued" : "command.awaiting_approval", device.id, commandId, action);
    return json({ command: { id: commandId, deviceId: device.id, action, status: approved ? "queued" : "awaiting_approval", expiresAt } }, 201);
  }
  if (request.method === "GET" && path === "/v1/approvals/pending") {
    if (!constantTimeEqual(request.headers.get("x-ma-approval-token") || "", env.MA_PHONE_BRIDGE_APPROVAL_TOKEN)) return json({ error: "UNAUTHORIZED" }, 401);
    const rows = await env.DB.prepare("SELECT c.id,c.device_id,d.name AS device_name,c.action,c.payload_json,c.created_at,c.expires_at FROM phone_commands c JOIN phone_devices d ON d.id=c.device_id WHERE c.status='awaiting_approval' AND c.expires_at>? ORDER BY c.created_at LIMIT 50").bind(now()).all();
    return json({ commands: (rows.results || []).map(row => ({ id: row.id, deviceId: row.device_id, deviceName: row.device_name, action: row.action, payload: JSON.parse(row.payload_json), createdAt: row.created_at, expiresAt: row.expires_at })) });
  }
  const approveMatch = path.match(/^\/v1\/commands\/([0-9a-f-]{36})\/approve$/i);
  if (request.method === "POST" && approveMatch) {
    if (!constantTimeEqual(request.headers.get("x-ma-approval-token") || "", env.MA_PHONE_BRIDGE_APPROVAL_TOKEN)) return json({ error: "APPROVAL_REQUIRED" }, 401);
    const timestamp = now();
    const row = await env.DB.prepare(
      "UPDATE phone_commands SET status='queued',approved_by='admin',approved_at=? WHERE id=? AND status='awaiting_approval' AND expires_at>? RETURNING id,device_id,action"
    ).bind(timestamp, approveMatch[1], timestamp).first();
    if (!row) return json({ error: "COMMAND_NOT_APPROVABLE" }, 409);
    await event(env, "command.approved", row.device_id, row.id, row.action);
    return json({ id: row.id, status: "queued" });
  }
  const stopMatch = path.match(/^\/v1\/admin\/devices\/([0-9a-f-]{36})\/stop$/i);
  if (request.method === "POST" && stopMatch) {
    if (!admin(request, env)) return json({ error: "UNAUTHORIZED" }, 401);
    const deviceId = stopMatch[1], timestamp = now();
    await env.DB.batch([
      env.DB.prepare("UPDATE phone_devices SET status='paused',updated_at=? WHERE id=? AND status='active'").bind(timestamp, deviceId),
      env.DB.prepare("UPDATE phone_commands SET status='cancelled' WHERE device_id=? AND status IN ('queued','awaiting_approval')").bind(deviceId)
    ]);
    await event(env, "device.emergency_stop", deviceId);
    return json({ deviceId, status: "paused" });
  }
  const device = await deviceIdentity(request, env);
  if (!device) return json({ error: "DEVICE_UNAUTHORIZED" }, 401);
  if (request.method === "POST" && path === "/v1/device/heartbeat") {
    const timestamp = now();
    await env.DB.prepare("UPDATE phone_devices SET last_seen_at=?,updated_at=? WHERE id=?").bind(timestamp, timestamp, device.id).run();
    return json({ ok: true, deviceId: device.id, serverTime: timestamp });
  }
  if (request.method === "GET" && path === "/v1/device/commands") {
    const timestamp = now();
    await env.DB.prepare("UPDATE phone_devices SET last_seen_at=?,updated_at=? WHERE id=?").bind(timestamp, timestamp, device.id).run();
    await env.DB.prepare("UPDATE phone_commands SET status='expired' WHERE device_id=? AND status IN ('queued','awaiting_approval') AND expires_at<=?").bind(device.id, timestamp).run();
    const command = await env.DB.prepare(
      "UPDATE phone_commands SET status='delivered',delivered_at=? WHERE id=(SELECT id FROM phone_commands WHERE device_id=? AND status='queued' AND expires_at>? ORDER BY created_at LIMIT 1) AND status='queued' RETURNING id,action,payload_json,expires_at"
    ).bind(timestamp, device.id, timestamp).first();
    if (!command) return json({ command: null, serverTime: timestamp });
    await event(env, "command.delivered", device.id, command.id, command.action);
    return json({ command: { id: command.id, action: command.action, payload: JSON.parse(command.payload_json), expiresAt: command.expires_at } });
  }
  const resultMatch = path.match(/^\/v1\/device\/commands\/([0-9a-f-]{36})\/result$/i);
  if (request.method === "POST" && resultMatch) {
    let body;
    try { body = await bodyJson(request); } catch (e) { return json({ error: e.message }, 400); }
    if (!["completed", "failed"].includes(body.status)) return json({ error: "RESULT_STATUS_INVALID" }, 400);
    const resultJson = JSON.stringify(body.result ?? {}).slice(0, 4000), timestamp = now();
    const row = await env.DB.prepare(
      "UPDATE phone_commands SET status=?,result_json=?,error_code=?,completed_at=? WHERE id=? AND device_id=? AND status='delivered' RETURNING id,action"
    ).bind(body.status, resultJson, body.status === "failed" ? String(body.errorCode || "DEVICE_ACTION_FAILED").slice(0, 80) : null,
      timestamp, resultMatch[1], device.id).first();
    if (!row) return json({ error: "COMMAND_NOT_FOUND_OR_NOT_DELIVERED" }, 404);
    await event(env, "command." + body.status, device.id, row.id, row.action);
    return json({ id: row.id, status: body.status });
  }
  return json({ error: "NOT_FOUND" }, 404);
}
export default {
  async fetch(request, env) {
    try { return await handle(request, env); }
    catch (error) {
      console.error("MA Phone Bridge request failed:", String(error?.message || error).slice(0, 120));
      return json({ error: "INTERNAL_ERROR" }, 500);
    }
  }
};
