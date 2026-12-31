const PROTOCOL_VERSIONS = new Set(["2025-11-25", "2025-06-18", "2025-03-26"]);
const MAX_BODY_BYTES = 16 * 1024;
const TOOLS = Object.freeze([{
  name: "ma_public_status",
  description: "Read-only public status of the MA Core MCP gateway. Does not expose tasks, memory, agents, credentials, or private system data.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
}, {
  name: "ma_mcp_registry_search",
  description: "Search the official public MCP server metadata registry by server name. Discovery only: results are untrusted metadata and are not connected to or security-scanned by MA.",
  inputSchema: {
    type: "object",
    properties: {
      query: { type: "string", minLength: 3, maxLength: 80, description: "Substring to search in MCP server names." },
      limit: { type: "integer", minimum: 1, maximum: 10, default: 5 }
    },
    required: ["query"],
    additionalProperties: false
  },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }
}]);

function json(data, status = 200, protocolVersion) {
  const headers = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" };
  if (protocolVersion) headers["MCP-Protocol-Version"] = protocolVersion;
  return new Response(JSON.stringify(data), { status, headers });
}
function rpcError(id, code, message, status = 200) {
  return json({ jsonrpc: "2.0", id, error: { code, message } }, status);
}
function validId(id) {
  return typeof id === "string" || (typeof id === "number" && Number.isFinite(id));
}
async function readLimited(request) {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}


async function enforceRegistryRateLimit(request, env) {
  if (!env?.DB?.prepare) return { ok: false, unavailable: true };
  const address = (request.headers.get("cf-connecting-ip") || "unknown").trim().slice(0, 64);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("ma-public-registry:" + address));
  const clientHash = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
  const timestamp = Date.now();
  try {
    const row = await env.DB.prepare(
      "INSERT INTO public_mcp_rate_limits (client_hash, window_started_at, request_count) VALUES (?, ?, 1) " +
      "ON CONFLICT(client_hash) DO UPDATE SET " +
      "request_count = CASE WHEN public_mcp_rate_limits.window_started_at <= ? THEN 1 ELSE public_mcp_rate_limits.request_count + 1 END, " +
      "window_started_at = CASE WHEN public_mcp_rate_limits.window_started_at <= ? THEN excluded.window_started_at ELSE public_mcp_rate_limits.window_started_at END " +
      "RETURNING request_count"
    ).bind(clientHash, timestamp, timestamp - 60000, timestamp - 60000).first();
    await env.DB.prepare("DELETE FROM public_mcp_rate_limits WHERE window_started_at < ?").bind(timestamp - 60000).run();
    return { ok: Number(row?.request_count) <= 15 };
  } catch {
    return { ok: false, unavailable: true };
  }
}

async function searchOfficialRegistry(query, limit, fetchImpl) {
  const endpoint = new URL("https://registry.modelcontextprotocol.io/v0.1/servers");
  endpoint.searchParams.set("search", query);
  endpoint.searchParams.set("version", "latest");
  endpoint.searchParams.set("limit", String(limit));
  let response;
  try {
    response = await fetchImpl(endpoint.toString(), {
      method: "GET",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(8000),
      cf: { cacheTtl: 60, cacheEverything: true }
    });
  } catch {
    return { ok: false, error: "REGISTRY_UNAVAILABLE", message: "The public MCP registry could not be reached." };
  }
  if (!response.ok) return { ok: false, error: "REGISTRY_UPSTREAM_ERROR", message: "The public MCP registry returned an unsuccessful response." };
  let payload;
  try { payload = await response.json(); }
  catch { return { ok: false, error: "REGISTRY_INVALID_RESPONSE", message: "The public MCP registry returned invalid data." }; }
  const results = [];
  for (const entry of Array.isArray(payload?.servers) ? payload.servers : []) {
    const server = entry?.server || entry;
    const official = entry?._meta?.["io.modelcontextprotocol.registry/official"];
    if (!server || typeof server.name !== "string" || (official?.status && official.status !== "active")) continue;
    const remotes = (Array.isArray(server.remotes) ? server.remotes : []).slice(0, 5).map(remote => {
      if (!remote || typeof remote.url !== "string") return null;
      try {
        const parsed = new URL(remote.url);
        if (parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
        return { type: String(remote.type || "unknown").slice(0, 40), endpoint: parsed.origin + parsed.pathname.slice(0, 240) };
      } catch { return null; }
    }).filter(Boolean);
    results.push({
      name: server.name.slice(0, 180),
      title: typeof server.title === "string" ? server.title.slice(0, 120) : "",
      description: typeof server.description === "string" ? server.description.slice(0, 500) : "",
      version: typeof server.version === "string" ? server.version.slice(0, 80) : "",
      remotes,
      trust: "metadata-only-unverified"
    });
    if (results.length >= limit) break;
  }
  return {
    ok: true,
    source: "https://registry.modelcontextprotocol.io",
    query,
    count: results.length,
    results,
    warning: "Registry metadata is not a security audit or proof that a server is safe, free, anonymous, or currently reachable. MA has not connected to these servers."
  };
}

/**
 * Anonymous MCP surface. Deliberately independent from the authenticated
 * private bridge and performs no database, memory, agent, or provider access.
 */
export async function handlePublicMcp(request, env = {}, fetchImpl = fetch) {
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  if (!(request.headers.get("content-type") || "").toLowerCase().includes("application/json")) {
    return json({ error: "Content-Type must be application/json" }, 415);
  }
  const length = Number(request.headers.get("content-length") || 0);
  if (Number.isFinite(length) && length > MAX_BODY_BYTES) return json({ error: "Request body too large" }, 413);
  const raw = await readLimited(request);
  if (raw === null) return json({ error: "Request body too large" }, 413);

  let message;
  try { message = JSON.parse(raw); }
  catch { return rpcError(null, -32700, "Parse error", 400); }
  if (!message || typeof message !== "object" || Array.isArray(message) || message.jsonrpc !== "2.0"
      || typeof message.method !== "string" || (message.id !== undefined && !validId(message.id))) {
    return rpcError(message?.id ?? null, -32600, "Invalid Request", 400);
  }
  if (Array.isArray(message)) return rpcError(null, -32600, "Batch requests are not supported", 400);

  const protocolHeader = request.headers.get("MCP-Protocol-Version");
  if (protocolHeader && !PROTOCOL_VERSIONS.has(protocolHeader)) {
    return rpcError(message.id ?? null, -32600, "Unsupported MCP protocol version", 400);
  }
  const notification = message.id === undefined;
  if (message.method.startsWith("notifications/")) return new Response(null, { status: 202, headers: { "cache-control": "no-store" } });
  if (notification) return new Response(null, { status: 202, headers: { "cache-control": "no-store" } });

  if (message.method === "initialize") {
    const requested = message.params?.protocolVersion;
    const version = PROTOCOL_VERSIONS.has(requested) ? requested : "2025-06-18";
    return json({ jsonrpc: "2.0", id: message.id, result: {
      protocolVersion: version,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: "ma-core-mcp-public", version: "1.0.0" },
      instructions: "Anonymous read-only public endpoint. Read-only public tools: ma_public_status and ma_mcp_registry_search. Registry search returns unverified metadata only. Private MA Core data and all write or execution actions remain on the authenticated bridge."
    } }, 200, version);
  }
  if (message.method === "ping") return json({ jsonrpc: "2.0", id: message.id, result: {} }, 200, protocolHeader);
  if (message.method === "tools/list") return json({ jsonrpc: "2.0", id: message.id, result: { tools: TOOLS } }, 200, protocolHeader);
  if (message.method === "tools/call") {
    const name = message.params?.name;
    const args = message.params?.arguments ?? {};
    if (name === "ma_mcp_registry_search") {
      if (!args || typeof args !== "object" || Array.isArray(args)
          || Object.keys(args).some(key => !["query", "limit"].includes(key))
          || typeof args.query !== "string" || args.query.trim().length < 3 || args.query.trim().length > 80
          || (args.limit !== undefined && (!Number.isInteger(args.limit) || args.limit < 1 || args.limit > 10))) {
        return json({ jsonrpc: "2.0", id: message.id, result: {
          content: [{ type: "text", text: JSON.stringify({ error: "INVALID_TOOL_ARGUMENTS", message: "Provide a query of 3–80 characters and an optional integer limit from 1 to 10." }) }],
          isError: true
        } }, 200, protocolHeader);
      }
      const rate = await enforceRegistryRateLimit(request, env);
      if (rate.unavailable) {
        return json({ jsonrpc: "2.0", id: message.id, result: {
          content: [{ type: "text", text: JSON.stringify({ error: "RATE_LIMIT_UNAVAILABLE", message: "Registry search is temporarily unavailable because its safety limiter could not be checked." }) }],
          isError: true
        } }, 200, protocolHeader);
      }
      if (!rate.ok) {
        return json({ jsonrpc: "2.0", id: message.id, result: {
          content: [{ type: "text", text: JSON.stringify({ error: "RATE_LIMITED", retryAfterSeconds: 60, message: "Registry search limit reached. Try again in about one minute." }) }],
          isError: true
        } }, 200, protocolHeader);
      }
      const result = await searchOfficialRegistry(args.query.trim(), args.limit ?? 5, fetchImpl);
      return json({ jsonrpc: "2.0", id: message.id, result: {
        content: [{ type: "text", text: JSON.stringify(result) }],
        ...(result.ok ? {} : { isError: true })
      } }, 200, protocolHeader);
    }
    if (name !== "ma_public_status") {
      return json({ jsonrpc: "2.0", id: message.id, result: {
        content: [{ type: "text", text: JSON.stringify({ error: "PUBLIC_TOOL_NOT_AVAILABLE", message: "This public MCP endpoint exposes read-only status and public registry discovery only. Private MA Core operations require the authenticated bridge." }) }],
        isError: true
      } }, 200, protocolHeader);
    }
    if (!args || typeof args !== "object" || Array.isArray(args) || Object.keys(args).length !== 0) {
      return json({ jsonrpc: "2.0", id: message.id, result: {
        content: [{ type: "text", text: JSON.stringify({ error: "INVALID_TOOL_ARGUMENTS" }) }],
        isError: true
      } }, 200, protocolHeader);
    }
    return json({ jsonrpc: "2.0", id: message.id, result: {
      content: [{ type: "text", text: JSON.stringify({
        service: "ma-core-mcp-public",
        status: "available",
        access: "anonymous-read-only",
        exposedTools: ["ma_public_status", "ma_mcp_registry_search"],
        privateOperations: "authenticated-bridge-only",
        checkedAt: new Date().toISOString()
      }) }]
    } }, 200, protocolHeader);
  }
  return rpcError(message.id, -32601, "Method not found");
}
