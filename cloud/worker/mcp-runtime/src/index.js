import { DurableObject } from "cloudflare:workers";
import { Lifecycle } from "agents/lifecycle";
import { MCPClientManager } from "agents/mcp/client";
import { isAllowedMcpUrl, validMcpRuntimeConnectRequest, sanitizeDiscoveredMcpTools } from "./runtime-utils.js";

const MAX_BODY_BYTES = 16 * 1024;

function json(data, status = 200) {
  return Response.json(data, {
    status,
    headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" }
  });
}

async function readJson(request) {
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) return { error: "BODY_TOO_LARGE" };
  try { return { body: JSON.parse(raw) }; }
  catch { return { error: "INVALID_JSON" }; }
}

async function guardedMcpFetch(input, init) {
  const target = input instanceof Request ? input.url : String(input);
  if (!isAllowedMcpUrl(target)) throw new Error("MCP URL blocked by MA cloud policy");
  return fetch(input, init);
}

class MASafeMCPClientManager extends MCPClientManager {
  createConnection(id, url, options) {
    return super.createConnection(id, url, {
      ...options,
      transport: { ...options.transport, fetch: guardedMcpFetch }
    });
  }
}

/**
 * Stateful remote MCP client. Only the authenticated parent Worker can invoke it.
 * It discovers tools but never calls them; per-tool approval remains in D1.
 */
export class MAMcpRuntime extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.mcp = new MASafeMCPClientManager("ma-core-mcp-runtime", "0.1.0", { env });
    this.lifecycle = Lifecycle.install(this).use(this.mcp);
  }

  async onRequest(request) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname.endsWith("/status")) {
      await this.mcp.waitForConnections({ timeout: 10000 });
      const servers = this.mcp.listServers().map(server => ({
        id: server.id,
        name: server.name,
        state: this.mcp.mcpConnections[server.id]?.connectionState || "restoring"
      }));
      return json({ servers, toolsDiscovered: this.mcp.listTools().length, executionEnabled: false });
    }

    if (request.method === "POST" && url.pathname.endsWith("/connect")) {
      const parsed = await readJson(request);
      if (parsed.error) return json({ error: parsed.error }, parsed.error === "BODY_TOO_LARGE" ? 413 : 400);
      const body = parsed.body;
      if (!validMcpRuntimeConnectRequest(body)) {
        return json({ error: "INVALID_CONNECT_REQUEST" }, 400);
      }

      try {
        const existing = this.mcp.listServers().some(server => server.id === body.id);
        if (!existing) {
          await this.mcp.registerServer(body.id, {
            name: body.name.trim(),
            url: body.url,
            callbackUrl: body.callbackUrl,
            transport: { type: "streamable-http" }
          });
        }
        const connection = await this.mcp.connectToServer(body.id);
        if (connection.state === "authenticating") {
          return json({ state: "authenticating", authUrl: connection.authUrl, tools: [] });
        }
        if (connection.state === "failed") {
          return json({ state: "failed", error: "MCP_CONNECTION_FAILED", tools: [] }, 502);
        }
        const discovery = await this.mcp.discoverIfConnected(body.id, { timeoutMs: 20000 });
        if (!discovery?.success) {
          return json({ state: "discovery_failed", error: "MCP_DISCOVERY_FAILED", tools: [] }, 502);
        }
        return json({
          state: "ready",
          tools: sanitizeDiscoveredMcpTools(this.mcp.listTools({ serverId: body.id })),
          executionEnabled: false
        });
      } catch {
        return json({ state: "failed", error: "MCP_RUNTIME_ERROR", tools: [] }, 502);
      }
    }

    if (request.method === "POST" && url.pathname.endsWith("/disconnect")) {
      const parsed = await readJson(request);
      if (parsed.error) return json({ error: parsed.error }, parsed.error === "BODY_TOO_LARGE" ? 413 : 400);
      if (!parsed.body || typeof parsed.body.id !== "string" || !/^[a-z0-9][a-z0-9_-]{7,63}$/i.test(parsed.body.id)) return json({ error: "INVALID_SERVER_ID" }, 400);
      try {
        await this.mcp.removeServer(parsed.body.id);
        return json({ removed: true, id: parsed.body.id, executionEnabled: false });
      } catch {
        return json({ error: "MCP_DISCONNECT_FAILED" }, 502);
      }
    }

    return json({ error: "Not found" }, 404);
  }
}


export default {
  async fetch(request, env) {
    const id = env.MA_MCP_RUNTIME.idFromName("global");
    return env.MA_MCP_RUNTIME.get(id).fetch(request);
  }
};
