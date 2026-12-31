const PROTOCOL_VERSIONS = new Set(["2025-11-25", "2025-06-18", "2025-03-26"]);
const MAX_BODY_BYTES = 16 * 1024;
const TOOLS = Object.freeze([{
  name: "ma_public_status",
  description: "Read-only public status of the MA Core MCP gateway. Does not expose tasks, memory, agents, credentials, or private system data.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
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

/**
 * Anonymous MCP surface. Deliberately independent from the authenticated
 * private bridge and performs no database, memory, agent, or provider access.
 */
export async function handlePublicMcp(request) {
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
      instructions: "Anonymous read-only public endpoint. Only ma_public_status is available. Private MA Core data and all write or execution actions remain on the authenticated bridge."
    } }, 200, version);
  }
  if (message.method === "ping") return json({ jsonrpc: "2.0", id: message.id, result: {} }, 200, protocolHeader);
  if (message.method === "tools/list") return json({ jsonrpc: "2.0", id: message.id, result: { tools: TOOLS } }, 200, protocolHeader);
  if (message.method === "tools/call") {
    const name = message.params?.name;
    const args = message.params?.arguments ?? {};
    if (name !== "ma_public_status") {
      return json({ jsonrpc: "2.0", id: message.id, result: {
        content: [{ type: "text", text: JSON.stringify({ error: "PUBLIC_TOOL_NOT_AVAILABLE", message: "This public MCP endpoint exposes status only. Use the private authenticated bridge for authorized MA Core operations." }) }],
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
        exposedTools: ["ma_public_status"],
        privateOperations: "authenticated-bridge-only",
        checkedAt: new Date().toISOString()
      }) }]
    } }, 200, protocolHeader);
  }
  return rpcError(message.id, -32601, "Method not found");
}
