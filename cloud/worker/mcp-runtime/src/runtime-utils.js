const MAX_TOOLS = 100;
const MAX_SCHEMA_BYTES = 16 * 1024;

export function isAllowedMcpUrl(value) {
  if (typeof value !== "string" || value.length > 2048) return false;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return false;
    const host = url.hostname.toLowerCase().replace(/\\.$/, "");
    if (!host.includes(".") || host === "localhost" || host.endsWith(".localhost")
        || host.endsWith(".internal") || host.endsWith(".local") || host.endsWith(".lan")
        || host.endsWith(".home") || host.endsWith(".test")) return false;
    // Reject all IP literals in this cloud-first connector. The MCP SDK has
    // its own SSRF checks, but allows loopback for local development.
    if (host.startsWith("[") || /^\\d{1,3}(?:\\.\\d{1,3}){3}$/.test(host)) return false;
    return true;
  } catch { return false; }
}

export function validMcpRuntimeConnectRequest(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  if (typeof body.id !== "string" || !/^[a-z0-9][a-z0-9_-]{7,63}$/i.test(body.id)) return false;
  if (typeof body.name !== "string" || body.name.trim().length < 2 || body.name.length > 180) return false;
  return isAllowedMcpUrl(body.url) && isAllowedMcpUrl(body.callbackUrl);
}

export function sanitizeDiscoveredMcpTools(tools) {
  const output = [];
  for (const tool of (Array.isArray(tools) ? tools : []).slice(0, MAX_TOOLS)) {
    if (!tool || typeof tool.name !== "string" || !tool.name || tool.name.length > 128) continue;
    const schema = tool.inputSchema ?? tool.input_schema ?? { type: "object", properties: {} };
    let schemaJson;
    try { schemaJson = JSON.stringify(schema); } catch { continue; }
    if (!schemaJson || schemaJson.length > MAX_SCHEMA_BYTES || !schema || typeof schema !== "object" || Array.isArray(schema)) continue;
    output.push({
      name: tool.name,
      title: typeof tool.title === "string" ? tool.title.slice(0, 120) : "",
      description: typeof tool.description === "string" ? tool.description.slice(0, 1000) : "",
      inputSchema: schema,
      annotations: tool.annotations && typeof tool.annotations === "object" ? {
        readOnlyHint: tool.annotations.readOnlyHint === true,
        destructiveHint: tool.annotations.destructiveHint === true,
        idempotentHint: tool.annotations.idempotentHint === true,
        openWorldHint: tool.annotations.openWorldHint === true
      } : {}
    });
  }
  return output;
}
