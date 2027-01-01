const REGISTRY_BASE = "https://registry.modelcontextprotocol.io/v0.1/servers";
const MAX_SERVER_NAME = 180;
const MAX_REASON = 500;

// Fixed first-party candidates only. This route never accepts arbitrary URLs.
const CURATED_SERVERS = Object.freeze({
  "twilio-docs": Object.freeze({
    name: "com.twilio/docs",
    version: "unversioned",
    title: "Twilio Docs MCP",
    description: "Anonymous read-only search and retrieval of public Twilio API documentation.",
    endpoint: "https://mcp.twilio.com/docs",
    sourceUrl: "https://www.twilio.com/docs/ai/mcp"
  })
});

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" }
  });
}

async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

function safeRemotes(server) {
  const remotes = [];
  for (const remote of (Array.isArray(server?.remotes) ? server.remotes : []).slice(0, 10)) {
    if (!remote || !["streamable-http", "sse"].includes(remote.type) || typeof remote.url !== "string") continue;
    try {
      const url = new URL(remote.url);
      const host = url.hostname.toLowerCase().replace(/\.$/, "");
      if (url.protocol !== "https:" || url.username || url.password || !host.includes(".")
          || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal")
          || host.endsWith(".local") || host.endsWith(".lan") || host.endsWith(".home")
          || host.endsWith(".test") || host.startsWith("[") || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) continue;
      remotes.push({ type: remote.type, endpoint: url.origin + url.pathname.slice(0, 240) });
    } catch { /* Ignore malformed or unsupported remote endpoints. */ }
  }
  return remotes;
}

async function fetchOfficialServer(serverName, fetchImpl) {
  const url = REGISTRY_BASE + "/" + encodeURIComponent(serverName) + "/versions/latest";
  let response;
  try {
    response = await fetchImpl(url, {
      method: "GET",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(8000)
    });
  } catch {
    return { ok: false, status: 502, error: "REGISTRY_UNAVAILABLE" };
  }
  if (response.status === 404) return { ok: false, status: 404, error: "MCP_SERVER_NOT_FOUND" };
  if (!response.ok) return { ok: false, status: 502, error: "REGISTRY_UPSTREAM_ERROR" };
  let payload;
  try { payload = await response.json(); }
  catch { return { ok: false, status: 502, error: "REGISTRY_INVALID_RESPONSE" }; }
  const server = payload?.server || payload;
  const official = payload?._meta?.["io.modelcontextprotocol.registry/official"];
  if (!server || server.name !== serverName || official?.status !== "active") {
    return { ok: false, status: 409, error: "MCP_SERVER_NOT_ACTIVE_OR_IDENTITY_MISMATCH" };
  }
  if (typeof server.version !== "string" || !server.version || server.version.length > 80) {
    return { ok: false, status: 502, error: "REGISTRY_VERSION_INVALID" };
  }
  const remotes = safeRemotes(server);
  if (!remotes.length) return { ok: false, status: 422, error: "NO_SUPPORTED_HTTPS_REMOTE" };
  return {
    ok: true,
    server: {
      name: server.name,
      version: server.version,
      title: typeof server.title === "string" ? server.title.slice(0, 120) : "",
      description: typeof server.description === "string" ? server.description.slice(0, 1000) : "",
      remotes,
      sourceUrl: "https://registry.modelcontextprotocol.io"
    }
  };
}

async function callRuntime(env, path, payload) {
  if (!env?.MA_MCP_RUNTIME?.idFromName || !env?.MA_MCP_RUNTIME?.get) return { ok: false, error: "MCP_RUNTIME_UNAVAILABLE" };
  try {
    const runtimeId = env.MA_MCP_RUNTIME.idFromName("global");
    const response = await env.MA_MCP_RUNTIME.get(runtimeId).fetch(new Request("https://mcp-runtime.internal" + path, {
      method: payload ? "POST" : "GET",
      headers: payload ? { "content-type": "application/json" } : {},
      ...(payload ? { body: JSON.stringify(payload) } : {})
    }));
    let data;
    try { data = await response.json(); } catch { return { ok: false, error: "MCP_RUNTIME_INVALID_RESPONSE" }; }
    return { ok: response.ok, status: response.status, data };
  } catch {
    return { ok: false, error: "MCP_RUNTIME_UNAVAILABLE" };
  }
}

async function saveConnectionState(env, serverName, version, runtimeId, state, error = null) {
  const timestamp = new Date().toISOString();
  const connectedAt = state === "ready" ? timestamp : null;
  await env.DB.prepare(
    "INSERT INTO mcp_registry_connections (server_name, version, runtime_id, connection_state, last_error, connected_at, updated_at) " +
    "VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(server_name, version) DO UPDATE SET " +
    "runtime_id = excluded.runtime_id, connection_state = excluded.connection_state, last_error = excluded.last_error, " +
    "connected_at = CASE WHEN excluded.connection_state = 'ready' THEN excluded.connected_at ELSE mcp_registry_connections.connected_at END, " +
    "updated_at = excluded.updated_at"
  ).bind(serverName, version, runtimeId, state, error, connectedAt, timestamp).run();
}

async function storeDiscoveredTools(env, serverName, version, tools) {
  const timestamp = new Date().toISOString();
  const safeTools = Array.isArray(tools) ? tools.slice(0, 100) : [];
  for (const tool of safeTools) {
    if (!tool || typeof tool.name !== "string" || !tool.name || tool.name.length > 128) continue;
    const schema = tool.inputSchema && typeof tool.inputSchema === "object" && !Array.isArray(tool.inputSchema)
      ? tool.inputSchema : { type: "object", properties: {} };
    const annotations = tool.annotations && typeof tool.annotations === "object" ? tool.annotations : {};
    const schemaJson = JSON.stringify(schema);
    const annotationsJson = JSON.stringify(annotations);
    if (schemaJson.length > 16384) continue;
    const toolHash = await sha256(JSON.stringify({ name: tool.name, description: tool.description || "", schema, annotations }));
    await env.DB.prepare(
      "INSERT INTO mcp_registry_tools (server_name, version, tool_name, title, description, input_schema_json, annotations_json, tool_hash, approval_status, last_discovered_at, updated_at) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?) ON CONFLICT(server_name, version, tool_name) DO UPDATE SET " +
      "title = excluded.title, description = excluded.description, input_schema_json = excluded.input_schema_json, " +
      "annotations_json = excluded.annotations_json, " +
      "approval_status = CASE WHEN mcp_registry_tools.tool_hash <> excluded.tool_hash THEN 'pending' ELSE mcp_registry_tools.approval_status END, " +
      "tool_hash = excluded.tool_hash, last_discovered_at = excluded.last_discovered_at, updated_at = excluded.updated_at"
    ).bind(serverName, version, tool.name, String(tool.title || "").slice(0, 120), String(tool.description || "").slice(0, 1000), schemaJson, annotationsJson, toolHash, timestamp, timestamp).run();
  }
  const names = safeTools.filter(tool => tool && typeof tool.name === "string" && tool.name.length <= 128).map(tool => tool.name);
  if (!names.length) {
    await env.DB.prepare("DELETE FROM mcp_registry_tools WHERE server_name = ? AND version = ?").bind(serverName, version).run();
  } else {
    const placeholders = names.map(() => "?").join(",");
    await env.DB.prepare("DELETE FROM mcp_registry_tools WHERE server_name = ? AND version = ? AND tool_name NOT IN (" + placeholders + ")")
      .bind(serverName, version, ...names).run();
  }
}



/** Return only tools that have passed both server and per-tool governance. */
export async function handleMcpToolCatalog(request, env, { identity = null, isAdmin = false } = {}) {
  if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
  if (!isAdmin && (!identity || !Array.isArray(identity.scopes) || !identity.scopes.includes("tools:invoke"))) {
    return json({ error: "MCP_TOOL_INVOKE_SCOPE_REQUIRED" }, 403);
  }
  const rows = await env.DB.prepare(
    "SELECT r.server_name, r.version, r.title AS server_title, t.tool_name, t.title, t.description, t.input_schema_json, t.annotations_json " +
    "FROM mcp_registry r INNER JOIN mcp_registry_tools t ON t.server_name = r.server_name AND t.version = r.version " +
    "WHERE r.trust_status = 'approved' AND r.connection_status = 'connected' AND t.approval_status = 'approved' " +
    "ORDER BY r.server_name, t.tool_name LIMIT 100"
  ).all();
  const tools = (rows.results || []).filter(row => {
    const annotations = parseJsonObject(row.annotations_json);
    return annotations?.readOnlyHint === true && annotations.destructiveHint !== true && annotations.openWorldHint !== true;
  }).map(row => ({
    serverName: row.server_name,
    version: row.version,
    serverTitle: row.server_title,
    toolName: row.tool_name,
    title: row.title,
    description: row.description,
    inputSchema: parseJsonObject(row.input_schema_json) || { type: "object", properties: {} }
  }));
  return json({
    tools,
    count: tools.length,
    policy: "only approved, connected servers and individually approved read-only tools are discoverable",
    executionEnabled: tools.length > 0
  });
}

function parseJsonObject(value) {
  try {
    const parsed = JSON.parse(value || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch { return null; }
}

function validateJsonSchema(schema, value, depth = 0) {
  if (!schema || typeof schema !== "object" || Array.isArray(schema) || depth > 12) return false;
  const allowedKeywords = new Set(["type", "properties", "required", "additionalProperties", "enum", "items", "minLength", "maxLength", "minimum", "maximum", "minItems", "maxItems", "uniqueItems", "description", "default", "title"]);
  if (Object.keys(schema).some(key => !allowedKeywords.has(key))) return false;
  if (Array.isArray(schema.enum) && !schema.enum.some(item => JSON.stringify(item) === JSON.stringify(value))) return false;
  switch (schema.type) {
    case "object": {
      if (!value || typeof value !== "object" || Array.isArray(value)) return false;
      if (schema.properties !== undefined && (!schema.properties || typeof schema.properties !== "object" || Array.isArray(schema.properties))) return false;
      if (schema.required !== undefined && !Array.isArray(schema.required)) return false;
      const properties = schema.properties || {};
      const required = schema.required || [];
      if (required.some(key => typeof key !== "string" || !Object.prototype.hasOwnProperty.call(value, key))) return false;
      if (schema.additionalProperties === false && Object.keys(value).some(key => !Object.prototype.hasOwnProperty.call(properties, key))) return false;
      if (Object.keys(value).some(key => !Object.prototype.hasOwnProperty.call(properties, key))) return false;
      return Object.entries(value).every(([key, item]) => validateJsonSchema(properties[key], item, depth + 1));
    }
    case "array": {
      if (!Array.isArray(value)) return false;
      if (Number.isInteger(schema.minItems) && value.length < schema.minItems) return false;
      if (Number.isInteger(schema.maxItems) && value.length > schema.maxItems) return false;
      if (schema.uniqueItems === true && new Set(value.map(item => JSON.stringify(item))).size !== value.length) return false;
      return Boolean(schema.items) && value.every(item => validateJsonSchema(schema.items, item, depth + 1));
    }
    case "string":
      return typeof value === "string"
        && (!Number.isInteger(schema.minLength) || value.length >= schema.minLength)
        && (!Number.isInteger(schema.maxLength) || value.length <= schema.maxLength);
    case "integer":
      return Number.isInteger(value)
        && (typeof schema.minimum !== "number" || value >= schema.minimum)
        && (typeof schema.maximum !== "number" || value <= schema.maximum);
    case "number":
      return typeof value === "number" && Number.isFinite(value)
        && (typeof schema.minimum !== "number" || value >= schema.minimum)
        && (typeof schema.maximum !== "number" || value <= schema.maximum);
    case "boolean": return typeof value === "boolean";
    default: return false;
  }
}

/**
 * Agent-facing, fail-closed execution lane. Only explicitly approved read-only
 * tools on approved, connected servers can be invoked.
 */
export async function handleMcpToolCall(request, env, { identity = null, isAdmin = false } = {}) {
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  if (!isAdmin && (!identity || !Array.isArray(identity.scopes) || !identity.scopes.includes("tools:invoke"))) {
    return json({ error: "MCP_TOOL_INVOKE_SCOPE_REQUIRED" }, 403);
  }
  let body;
  try { body = await request.json(); } catch { return json({ error: "INVALID_JSON" }, 400); }
  if (!body || typeof body !== "object" || Array.isArray(body)
      || Object.keys(body).some(key => !["serverName", "version", "toolName", "arguments"].includes(key))
      || typeof body.serverName !== "string" || body.serverName.length > MAX_SERVER_NAME
      || typeof body.version !== "string" || body.version.length > 80
      || typeof body.toolName !== "string" || body.toolName.length > 128
      || !body.arguments || typeof body.arguments !== "object" || Array.isArray(body.arguments)) {
    return json({ error: "INVALID_MCP_TOOL_REQUEST" }, 400);
  }
  const argsJson = JSON.stringify(body.arguments);
  if (new TextEncoder().encode(argsJson).byteLength > 16 * 1024) return json({ error: "MCP_TOOL_ARGUMENTS_TOO_LARGE" }, 413);
  const server = await env.DB.prepare(
    "SELECT trust_status, connection_status FROM mcp_registry WHERE server_name = ? AND version = ?"
  ).bind(body.serverName, body.version).first();
  if (!server || server.trust_status !== "approved" || server.connection_status !== "connected") {
    return json({ error: "MCP_SERVER_NOT_READY" }, 409);
  }
  const tool = await env.DB.prepare(
    "SELECT input_schema_json, annotations_json, approval_status, tool_hash FROM mcp_registry_tools WHERE server_name = ? AND version = ? AND tool_name = ?"
  ).bind(body.serverName, body.version, body.toolName).first();
  if (!tool || tool.approval_status !== "approved") return json({ error: "MCP_TOOL_NOT_APPROVED" }, 403);
  const annotations = parseJsonObject(tool.annotations_json);
  if (!annotations || annotations.readOnlyHint !== true || annotations.destructiveHint === true || annotations.openWorldHint === true) {
    return json({ error: "MCP_TOOL_NOT_READ_ONLY" }, 403);
  }
  const schema = parseJsonObject(tool.input_schema_json);
  if (!schema || schema.type !== "object" || !validateJsonSchema(schema, body.arguments)) {
    return json({ error: "MCP_TOOL_ARGUMENTS_INVALID" }, 400);
  }
  const runtimeId = "mcp_" + (await sha256(body.serverName + "@" + body.version)).slice(0, 32);
  const runtime = await callRuntime(env, "/call-tool", { id: runtimeId, name: body.toolName, arguments: body.arguments });
  if (!runtime.ok || runtime.data?.ok !== true) {
    await audit(env, "mcp.tool_call.failed", String(identity?.id || identity?.agentId || "unknown").slice(0, 100) + ":" + body.serverName + "@" + body.version + ":" + body.toolName);
    return json({ error: runtime.data?.error || runtime.error || "MCP_TOOL_CALL_FAILED" }, 502);
  }
  const result = runtime.data.result;
  const serialized = JSON.stringify(result);
  if (new TextEncoder().encode(serialized).byteLength > 48 * 1024) {
    await audit(env, "mcp.tool_call.failed", String(identity?.id || identity?.agentId || "unknown").slice(0, 100) + ":" + body.serverName + "@" + body.version + ":" + body.toolName + ":result-too-large");
    return json({ error: "MCP_TOOL_RESULT_TOO_LARGE" }, 502);
  }
  await audit(env, "mcp.tool_call.succeeded", String(identity?.id || identity?.agentId || "unknown").slice(0, 100) + ":" + body.serverName + "@" + body.version + ":" + body.toolName);
  return json({
    serverName: body.serverName,
    toolName: body.toolName,
    result,
    executionEnabled: true,
    policy: "approved-read-only-tool"
  });
}

async function decodeSegment(value) {
  try { return decodeURIComponent(value); } catch { return null; }
}

async function audit(env, eventType, detail) {
  try {
    await env.DB.prepare("INSERT INTO events (id, event_type, detail, created_at) VALUES (?, ?, ?, ?)")
      .bind(crypto.randomUUID(), eventType, String(detail).slice(0, 300), new Date().toISOString()).run();
  } catch { /* Audit degradation must not turn a successful registry write into a false failure. */ }
}

/**
 * Private, admin-only MCP catalog and connection governance.
 * Only explicitly approved servers may be connected; discovered tools remain pending until individually approved.
 */
export async function handleMcpRegistryApi(request, env, isAdmin, fetchImpl = fetch) {
  if (!isAdmin) return json({ error: "Administrator authorization required" }, 403);
  if (!env?.DB?.prepare) return json({ error: "Registry database unavailable" }, 503);
  const url = new URL(request.url);
  const path = url.pathname;

  if (path === "/api/mcp/registry" && request.method === "GET") {
    const status = url.searchParams.get("trustStatus");
    if (status && !["unverified", "approved", "blocked"].includes(status)) return json({ error: "INVALID_TRUST_STATUS" }, 400);
    const rows = status
      ? await env.DB.prepare("SELECT server_name, version, title, description, remotes_json, source_url, manifest_hash, trust_status, review_reason, reviewed_at, discovered_at, updated_at, connection_status FROM mcp_registry WHERE trust_status = ? ORDER BY updated_at DESC LIMIT 100").bind(status).all()
      : await env.DB.prepare("SELECT server_name, version, title, description, remotes_json, source_url, manifest_hash, trust_status, review_reason, reviewed_at, discovered_at, updated_at, connection_status FROM mcp_registry ORDER BY updated_at DESC LIMIT 100").all();
    return json({
      servers: (rows.results || []).map(row => ({ ...row, remotes: safeParseRemotes(row.remotes_json), remotes_json: undefined })),
      policy: "discovered metadata is untrusted; admin review required; approved means metadata reviewed only; all entries remain disconnected"
    });
  }

  if (path === "/api/mcp/registry/import-curated" && request.method === "POST") {
    let body;
    try { body = await request.json(); } catch { return json({ error: "INVALID_JSON" }, 400); }
    if (!body || typeof body.catalogId !== "string" || Object.keys(body).some(key => key !== "catalogId")) {
      return json({ error: "INVALID_CURATED_CATALOG_ID" }, 400);
    }
    const candidate = CURATED_SERVERS[body.catalogId];
    if (!candidate) return json({ error: "CURATED_SERVER_NOT_FOUND" }, 404);
    const remotes = [{ type: "streamable-http", endpoint: candidate.endpoint }];
    const metadata = JSON.stringify({
      name: candidate.name, version: candidate.version, title: candidate.title,
      description: candidate.description, remotes
    });
    const manifestHash = await sha256(metadata);
    const timestamp = new Date().toISOString();
    const previous = await env.DB.prepare("SELECT manifest_hash, connection_status FROM mcp_registry WHERE server_name = ? AND version = ?")
      .bind(candidate.name, candidate.version).first();
    const metadataChanged = Boolean(previous && previous.manifest_hash !== manifestHash);
    try {
      await env.DB.prepare(
        "INSERT INTO mcp_registry (server_name, version, title, description, remotes_json, source_url, manifest_hash, trust_status, discovered_at, updated_at, connection_status) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, 'unverified', ?, ?, 'not_connected') " +
        "ON CONFLICT(server_name, version) DO UPDATE SET " +
        "title = excluded.title, description = excluded.description, remotes_json = excluded.remotes_json, " +
        "source_url = excluded.source_url, " +
        "trust_status = CASE WHEN mcp_registry.manifest_hash <> excluded.manifest_hash THEN 'unverified' ELSE mcp_registry.trust_status END, " +
        "review_reason = CASE WHEN mcp_registry.manifest_hash <> excluded.manifest_hash THEN NULL ELSE mcp_registry.review_reason END, " +
        "reviewed_at = CASE WHEN mcp_registry.manifest_hash <> excluded.manifest_hash THEN NULL ELSE mcp_registry.reviewed_at END, " +
        "connection_status = CASE WHEN mcp_registry.manifest_hash <> excluded.manifest_hash THEN 'disabled' ELSE mcp_registry.connection_status END, " +
        "manifest_hash = excluded.manifest_hash, updated_at = excluded.updated_at"
      ).bind(candidate.name, candidate.version, candidate.title, candidate.description, JSON.stringify(remotes), candidate.sourceUrl, manifestHash, timestamp, timestamp).run();
    } catch {
      return json({ error: "MCP_REGISTRY_WRITE_FAILED" }, 503);
    }
    if (metadataChanged) {
      const runtimeId = "mcp_" + (await sha256(candidate.name + "@" + candidate.version)).slice(0, 32);
      if (previous.connection_status === "connected") await callRuntime(env, "/disconnect", { id: runtimeId });
      await env.DB.prepare("UPDATE mcp_registry_tools SET approval_status = 'pending', updated_at = ? WHERE server_name = ? AND version = ?")
        .bind(timestamp, candidate.name, candidate.version).run();
      await saveConnectionState(env, candidate.name, candidate.version, runtimeId, "metadata_changed");
    }
    const saved = await env.DB.prepare("SELECT trust_status, connection_status FROM mcp_registry WHERE server_name = ? AND version = ?")
      .bind(candidate.name, candidate.version).first();
    await audit(env, "mcp.registry.curated_imported", candidate.name + "@" + candidate.version);
    return json({
      serverName: candidate.name,
      version: candidate.version,
      sourceType: "curated-first-party",
      sourceUrl: candidate.sourceUrl,
      trustStatus: saved?.trust_status || "unverified",
      connectionStatus: metadataChanged ? "disabled" : (saved?.connection_status || "not_connected"),
      executionEnabled: false,
      note: "Imported from a fixed first-party catalog. This does not approve, connect, or execute the MCP server."
    }, 201);
  }

  if (path === "/api/mcp/registry/import" && request.method === "POST") {
    let body;
    try { body = await request.json(); } catch { return json({ error: "INVALID_JSON" }, 400); }
    if (!body || typeof body.serverName !== "string" || body.serverName.trim().length < 3
        || body.serverName.trim().length > MAX_SERVER_NAME || body.serverName !== body.serverName.trim()
        || !/^[A-Za-z0-9.-]{2,120}\/[A-Za-z0-9._-]{1,120}$/u.test(body.serverName)) {
      return json({ error: "INVALID_SERVER_NAME" }, 400);
    }
    const found = await fetchOfficialServer(body.serverName, fetchImpl);
    if (!found.ok) return json({ error: found.error }, found.status);
    const server = found.server;
    const metadata = JSON.stringify({
      name: server.name, version: server.version, title: server.title,
      description: server.description, remotes: server.remotes
    });
    const manifestHash = await sha256(metadata);
    const timestamp = new Date().toISOString();
    const previous = await env.DB.prepare("SELECT manifest_hash, connection_status FROM mcp_registry WHERE server_name = ? AND version = ?").bind(server.name, server.version).first();
    const metadataChanged = Boolean(previous && previous.manifest_hash !== manifestHash);
    try {
      await env.DB.prepare(
        "INSERT INTO mcp_registry (server_name, version, title, description, remotes_json, source_url, manifest_hash, trust_status, discovered_at, updated_at, connection_status) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, 'unverified', ?, ?, 'not_connected') " +
        "ON CONFLICT(server_name, version) DO UPDATE SET " +
        "title = excluded.title, description = excluded.description, remotes_json = excluded.remotes_json, " +
        "source_url = excluded.source_url, " +
        "trust_status = CASE WHEN mcp_registry.manifest_hash <> excluded.manifest_hash THEN 'unverified' ELSE mcp_registry.trust_status END, " +
        "review_reason = CASE WHEN mcp_registry.manifest_hash <> excluded.manifest_hash THEN NULL ELSE mcp_registry.review_reason END, " +
        "reviewed_at = CASE WHEN mcp_registry.manifest_hash <> excluded.manifest_hash THEN NULL ELSE mcp_registry.reviewed_at END, " +
        "connection_status = CASE WHEN mcp_registry.manifest_hash <> excluded.manifest_hash THEN 'disabled' ELSE mcp_registry.connection_status END, " +
        "manifest_hash = excluded.manifest_hash, updated_at = excluded.updated_at"
      ).bind(server.name, server.version, server.title, server.description, JSON.stringify(server.remotes), server.sourceUrl, manifestHash, timestamp, timestamp).run();
    } catch {
      return json({ error: "MCP_REGISTRY_WRITE_FAILED" }, 503);
    }
    const saved = await env.DB.prepare("SELECT trust_status FROM mcp_registry WHERE server_name = ? AND version = ?").bind(server.name, server.version).first();
    if (metadataChanged) {
      const runtimeId = "mcp_" + (await sha256(server.name + "@" + server.version)).slice(0, 32);
      if (previous.connection_status === "connected") await callRuntime(env, "/disconnect", { id: runtimeId });
      await env.DB.prepare("UPDATE mcp_registry_tools SET approval_status = 'pending', updated_at = ? WHERE server_name = ? AND version = ?").bind(timestamp, server.name, server.version).run();
      await saveConnectionState(env, server.name, server.version, runtimeId, "metadata_changed");
    }
    await audit(env, "mcp.registry.imported", server.name + "@" + server.version);
    return json({
      serverName: server.name, version: server.version, trustStatus: saved?.trust_status || "unverified",
      connectionStatus: metadataChanged ? "disabled" : (previous?.connection_status || "not_connected"), manifestHash,
      note: "Imported official registry metadata only. No third-party MCP endpoint was contacted."
    }, 201);
  }

  const connect = path.match(/^\/api\/mcp\/registry\/([^/]+)\/([^/]+)\/connect$/);
  if (connect && request.method === "POST") {
    const serverName = await decodeSegment(connect[1]);
    const version = await decodeSegment(connect[2]);
    if (!serverName || !version) return json({ error: "INVALID_SERVER_ID" }, 400);
    const server = await env.DB.prepare("SELECT title, remotes_json, trust_status FROM mcp_registry WHERE server_name = ? AND version = ?").bind(serverName, version).first();
    if (!server) return json({ error: "MCP_SERVER_NOT_FOUND" }, 404);
    if (server.trust_status !== "approved") return json({ error: "MCP_SERVER_NOT_APPROVED" }, 409);
    const remote = safeParseRemotes(server.remotes_json).find(item => item.type === "streamable-http" && typeof item.endpoint === "string");
    if (!remote) return json({ error: "NO_SUPPORTED_STREAMABLE_HTTP_REMOTE" }, 422);
    const runtimeId = "mcp_" + (await sha256(serverName + "@" + version)).slice(0, 32);
    await env.DB.prepare("UPDATE mcp_registry SET connection_status = 'not_connected', updated_at = ? WHERE server_name = ? AND version = ?").bind(new Date().toISOString(), serverName, version).run();
    await saveConnectionState(env, serverName, version, runtimeId, "connecting");
    // MCPClientManager applies its own redirect-target URL policy; retain the Workers fetch default.
    const runtime = await callRuntime(env, "/connect", {
      id: runtimeId, name: server.title || serverName, url: remote.endpoint,
      callbackUrl: new URL("/api/mcp/runtime/oauth/callback", url.origin).toString()
    });
    if (!runtime.ok) {
      await saveConnectionState(env, serverName, version, runtimeId, "failed", runtime.error || runtime.data?.error || "MCP_RUNTIME_ERROR");
      return json({ error: runtime.error || runtime.data?.error || "MCP_RUNTIME_ERROR" }, 502);
    }
    const state = runtime.data?.state;
    if (state === "ready") {
      await storeDiscoveredTools(env, serverName, version, runtime.data.tools || []);
      await env.DB.prepare("UPDATE mcp_registry SET connection_status = 'connected', updated_at = ? WHERE server_name = ? AND version = ?").bind(new Date().toISOString(), serverName, version).run();
      await saveConnectionState(env, serverName, version, runtimeId, "ready");
      await audit(env, "mcp.registry.connected", serverName + "@" + version);
      const tools = await env.DB.prepare("SELECT tool_name, title, description, input_schema_json, annotations_json, approval_status, tool_hash FROM mcp_registry_tools WHERE server_name = ? AND version = ? ORDER BY tool_name").bind(serverName, version).all();
      return json({ state: "ready", serverName, version, tools: tools.results || [], executionEnabled: false });
    }
    if (state === "authenticating") {
      const authUrl = typeof runtime.data.authUrl === "string" && validOAuthUrl(runtime.data.authUrl) ? runtime.data.authUrl : null;
      await saveConnectionState(env, serverName, version, runtimeId, "authenticating");
      return json({ state, serverName, version, authUrl, executionEnabled: false });
    }
    await saveConnectionState(env, serverName, version, runtimeId, "failed", runtime.data?.error || state || "MCP_CONNECTION_FAILED");
    return json({ state: state || "failed", error: runtime.data?.error || "MCP_CONNECTION_FAILED", executionEnabled: false }, 502);
  }

  const disconnect = path.match(/^\/api\/mcp\/registry\/([^/]+)\/([^/]+)\/disconnect$/);
  if (disconnect && request.method === "POST") {
    const serverName = await decodeSegment(disconnect[1]);
    const version = await decodeSegment(disconnect[2]);
    if (!serverName || !version) return json({ error: "INVALID_SERVER_ID" }, 400);
    const server = await env.DB.prepare("SELECT trust_status FROM mcp_registry WHERE server_name = ? AND version = ?").bind(serverName, version).first();
    if (!server) return json({ error: "MCP_SERVER_NOT_FOUND" }, 404);
    const runtimeId = "mcp_" + (await sha256(serverName + "@" + version)).slice(0, 32);
    const runtime = await callRuntime(env, "/disconnect", { id: runtimeId });
    if (!runtime.ok && runtime.status !== 404) return json({ error: runtime.error || runtime.data?.error || "MCP_DISCONNECT_FAILED" }, 502);
    const timestamp = new Date().toISOString();
    await env.DB.prepare("UPDATE mcp_registry SET connection_status = 'disabled', updated_at = ? WHERE server_name = ? AND version = ?").bind(timestamp, serverName, version).run();
    await saveConnectionState(env, serverName, version, runtimeId, "disconnected");
    await audit(env, "mcp.registry.disconnected", serverName + "@" + version);
    return json({ serverName, version, connectionStatus: "disabled", executionEnabled: false });
  }

  const toolsPath = path.match(/^\/api\/mcp\/registry\/([^/]+)\/([^/]+)\/tools$/);
  if (toolsPath && request.method === "GET") {
    const serverName = await decodeSegment(toolsPath[1]);
    const version = await decodeSegment(toolsPath[2]);
    if (!serverName || !version) return json({ error: "INVALID_SERVER_ID" }, 400);
    const tools = await env.DB.prepare("SELECT tool_name, title, description, input_schema_json, annotations_json, approval_status, tool_hash, last_discovered_at FROM mcp_registry_tools WHERE server_name = ? AND version = ? ORDER BY tool_name").bind(serverName, version).all();
    return json({ tools: tools.results || [], executionEnabled: false });
  }

  const toolReview = path.match(/^\/api\/mcp\/registry\/([^/]+)\/([^/]+)\/tools\/([^/]+)\/review$/);
  if (toolReview && request.method === "POST") {
    const serverName = await decodeSegment(toolReview[1]);
    const version = await decodeSegment(toolReview[2]);
    const toolName = await decodeSegment(toolReview[3]);
    if (!serverName || !version || !toolName) return json({ error: "INVALID_TOOL_ID" }, 400);
    let body;
    try { body = await request.json(); } catch { return json({ error: "INVALID_JSON" }, 400); }
    if (!body || !["approved", "blocked"].includes(body.approvalStatus)) return json({ error: "INVALID_TOOL_REVIEW" }, 400);
    const server = await env.DB.prepare("SELECT trust_status, connection_status FROM mcp_registry WHERE server_name = ? AND version = ?").bind(serverName, version).first();
    if (!server) return json({ error: "MCP_SERVER_NOT_FOUND" }, 404);
    if (server.trust_status !== "approved" || server.connection_status !== "connected") return json({ error: "MCP_SERVER_NOT_READY" }, 409);
    const result = await env.DB.prepare("UPDATE mcp_registry_tools SET approval_status = ?, updated_at = ? WHERE server_name = ? AND version = ? AND tool_name = ?")
      .bind(body.approvalStatus, new Date().toISOString(), serverName, version, toolName).run();
    if (!result.meta?.changes) return json({ error: "MCP_TOOL_NOT_FOUND" }, 404);
    await audit(env, "mcp.registry.tool_reviewed", serverName + "@" + version + ":" + toolName + ":" + body.approvalStatus);
    return json({ serverName, version, toolName, approvalStatus: body.approvalStatus, executionEnabled: false });
  }

  const review = path.match(/^\/api\/mcp\/registry\/([^/]+)\/([^/]+)\/review$/);
  if (review && request.method === "POST") {
    let body;
    try { body = await request.json(); } catch { return json({ error: "INVALID_JSON" }, 400); }
    if (!body || !["approved", "blocked"].includes(body.trustStatus)
        || (body.reason !== undefined && typeof body.reason !== "string")) {
      return json({ error: "INVALID_REVIEW" }, 400);
    }
    const serverName = decodeURIComponent(review[1]);
    const version = decodeURIComponent(review[2]);
    const existing = await env.DB.prepare("SELECT trust_status, connection_status FROM mcp_registry WHERE server_name = ? AND version = ?").bind(serverName, version).first();
    if (!existing) return json({ error: "MCP_SERVER_NOT_FOUND" }, 404);
    const reason = (body.reason || "").trim().slice(0, MAX_REASON);
    const timestamp = new Date().toISOString();
    await env.DB.prepare("UPDATE mcp_registry SET trust_status = ?, review_reason = ?, reviewed_at = ?, updated_at = ? WHERE server_name = ? AND version = ?")
      .bind(body.trustStatus, reason, timestamp, timestamp, serverName, version).run();
    if (body.trustStatus === "blocked") {
      const runtimeId = "mcp_" + (await sha256(serverName + "@" + version)).slice(0, 32);
      await callRuntime(env, "/disconnect", { id: runtimeId });
      await env.DB.prepare("UPDATE mcp_registry SET connection_status = 'disabled', updated_at = ? WHERE server_name = ? AND version = ?").bind(timestamp, serverName, version).run();
      await env.DB.prepare("UPDATE mcp_registry_tools SET approval_status = 'blocked', updated_at = ? WHERE server_name = ? AND version = ?").bind(timestamp, serverName, version).run();
      await saveConnectionState(env, serverName, version, runtimeId, "disconnected");
    }
    await audit(env, "mcp.registry.reviewed", serverName + "@" + version + ":" + body.trustStatus);
    return json({
      serverName, version, trustStatus: body.trustStatus,
      connectionStatus: body.trustStatus === "blocked" ? "disabled" : (existing.connection_status || "not_connected"), reviewedAt: timestamp,
      note: "Review changes metadata trust only. It does not connect to or execute this MCP server."
    });
  }

  return json({ error: "Not found" }, 404);
}

function validOAuthUrl(value) {
  try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password; }
  catch { return false; }
}

function safeParseRemotes(value) {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}
