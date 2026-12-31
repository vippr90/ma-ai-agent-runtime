const REGISTRY_BASE = "https://registry.modelcontextprotocol.io/v0.1/servers";
const MAX_SERVER_NAME = 180;
const MAX_REASON = 500;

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
      if (url.protocol !== "https:" || url.username || url.password || url.hostname === "localhost" || url.hostname.endsWith(".localhost")) continue;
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

async function audit(env, eventType, detail) {
  try {
    await env.DB.prepare("INSERT INTO events (id, event_type, detail, created_at) VALUES (?, ?, ?, ?)")
      .bind(crypto.randomUUID(), eventType, String(detail).slice(0, 300), new Date().toISOString()).run();
  } catch { /* Audit degradation must not turn a successful registry write into a false failure. */ }
}

/**
 * Private, admin-only metadata catalog. Approval never establishes a connection.
 * Third-party MCP endpoints are stored as untrusted data and are never fetched here.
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
        "manifest_hash = excluded.manifest_hash, updated_at = excluded.updated_at"
      ).bind(server.name, server.version, server.title, server.description, JSON.stringify(server.remotes), server.sourceUrl, manifestHash, timestamp, timestamp).run();
    } catch {
      return json({ error: "MCP_REGISTRY_WRITE_FAILED" }, 503);
    }
    const saved = await env.DB.prepare("SELECT trust_status FROM mcp_registry WHERE server_name = ? AND version = ?").bind(server.name, server.version).first();
    await audit(env, "mcp.registry.imported", server.name + "@" + server.version);
    return json({
      serverName: server.name, version: server.version, trustStatus: saved?.trust_status || "unverified",
      connectionStatus: "not_connected", manifestHash,
      note: "Imported official registry metadata only. No third-party MCP endpoint was contacted."
    }, 201);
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
    const existing = await env.DB.prepare("SELECT trust_status FROM mcp_registry WHERE server_name = ? AND version = ?").bind(serverName, version).first();
    if (!existing) return json({ error: "MCP_SERVER_NOT_FOUND" }, 404);
    const reason = (body.reason || "").trim().slice(0, MAX_REASON);
    const timestamp = new Date().toISOString();
    await env.DB.prepare("UPDATE mcp_registry SET trust_status = ?, review_reason = ?, reviewed_at = ?, updated_at = ? WHERE server_name = ? AND version = ?")
      .bind(body.trustStatus, reason, timestamp, timestamp, serverName, version).run();
    await audit(env, "mcp.registry.reviewed", serverName + "@" + version + ":" + body.trustStatus);
    return json({
      serverName, version, trustStatus: body.trustStatus,
      connectionStatus: "not_connected", reviewedAt: timestamp,
      note: "Review changes metadata trust only. It does not connect to or execute this MCP server."
    });
  }

  return json({ error: "Not found" }, 404);
}

function safeParseRemotes(value) {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}
