import { DurableObject } from "cloudflare:workers";
import { Lifecycle } from "agents/lifecycle";
import { MCPClientManager } from "agents/mcp/client";
import { validMcpRuntimeConnectRequest, sanitizeDiscoveredMcpTools } from "./mcp-runtime-utils.js";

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

/**
 * Stateful remote MCP client. Only the authenticated parent Worker can invoke it.
 * It discovers tools but never calls them; per-tool approval remains in D1.
 */
export class MAMcpRuntime extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.mcp = new MCPClientManager("ma-core-mcp-runtime", "0.1.0", { env });
    this.lifecycle = Lifecycle.install(this).use(this.mcp);
  }

  async onRequest(request) {
    const url = new URL(request.url);
    if (request.method === "POST" && url.pathname.endsWith("/self-test")) {
      const serverId = "ma_smoke_twilio_docs";
      let toolCallsExecuted = 0;
      try {
        const previous = this.mcp.listServers().some(server => server.id === serverId);
        if (previous) await this.mcp.removeServer(serverId);
        await this.mcp.registerServer(serverId, {
          name: "Twilio Docs MCP smoke test",
          url: "https://mcp.twilio.com/docs",
          callbackUrl: "https://ma-cloud-workspace.vippr90.workers.dev/api/mcp/runtime/oauth/callback",
          transport: { type: "streamable-http" }
        });
        const connection = await this.mcp.connectToServer(serverId);
        if (connection.state !== "connected") {
          return json({ ok: false, state: connection.state, error: connection.error || "TWILIO_MCP_CONNECT_FAILED", toolCallsExecuted: 0 }, 502);
        }
        const discovery = await this.mcp.discoverIfConnected(serverId, { timeoutMs: 20000 });
        if (!discovery?.success) {
          return json({ ok: false, state: discovery?.state || "failed", error: discovery?.error || "TWILIO_MCP_DISCOVERY_FAILED", toolCallsExecuted: 0 }, 502);
        }
        const names = this.mcp.listTools({ serverId }).map(tool => tool.name).sort();
        const expected = ["twilio__retrieve", "twilio__search"];
        if (!expected.every(name => names.includes(name))) {
          return json({ ok: false, state: "unexpected_tools", tools: names, toolCallsExecuted: 0 }, 502);
        }
        // Twilio documents this endpoint as public, anonymous, and read-only.
        // Exercise only its documentation-search tool; never invoke a Twilio API.
        toolCallsExecuted = 1;
        const toolResult = await this.mcp.callTool({
          serverId,
          name: "twilio__search",
          arguments: { query: "Twilio Programmable Messaging SMS API documentation" }
        });
        const toolCallSucceeded = toolResult?.isError !== true
          && Array.isArray(toolResult?.content)
          && toolResult.content.length > 0;
        return json({
          ok: toolCallSucceeded,
          server: "twilio-docs-mcp",
          tools: names,
          toolCallsExecuted,
          toolCallName: "twilio__search",
          toolCallSucceeded,
          executionEnabled: false
        }, toolCallSucceeded ? 200 : 502);
      } catch (error) {
        const message = error instanceof Error ? error.message.slice(0, 300) : "TWILIO_MCP_SMOKE_TEST_FAILED";
        return json({ ok: false, error: message, toolCallsExecuted }, 502);
      } finally {
        try { await this.mcp.removeServer(serverId); } catch { /* Best-effort cleanup of the temporary probe. */ }
      }
    }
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

    if (request.method === "POST" && url.pathname.endsWith("/call-tool")) {
      const parsed = await readJson(request);
      if (parsed.error) return json({ error: parsed.error }, parsed.error === "BODY_TOO_LARGE" ? 413 : 400);
      const body = parsed.body;
      if (!body || typeof body.id !== "string" || !/^[a-z0-9][a-z0-9_-]{7,63}$/i.test(body.id)
          || typeof body.name !== "string" || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(body.name)
          || !body.arguments || typeof body.arguments !== "object" || Array.isArray(body.arguments)) {
        return json({ error: "INVALID_TOOL_CALL" }, 400);
      }
      try {
        await this.mcp.waitForConnections({ timeout: 10000 });
        const server = this.mcp.listServers().find(item => item.id === body.id);
        if (!server) return json({ error: "MCP_SERVER_NOT_REGISTERED" }, 404);
        let state = this.mcp.mcpConnections[body.id]?.connectionState || "restoring";
        if (state !== "connected" && state !== "ready") {
          // Durable Object wake-ups can leave a persisted server registered while
          // its transport is still restoring or has recorded a previous failure.
          // An explicit tool request is the bounded, user-authorized reconnect path.
          const connection = await this.mcp.connectToServer(body.id);
          if (connection.state === "connected") {
            const discovery = await this.mcp.discoverIfConnected(body.id, { timeoutMs: 20000 });
            if (!discovery?.success) {
              return json({ error: "MCP_RECONNECT_DISCOVERY_FAILED", state: discovery?.state || "failed" }, 502);
            }
          } else if (connection.state !== "ready") {
            return json({ error: "MCP_RECONNECT_FAILED", state: connection.state || state }, 502);
          }
          state = this.mcp.mcpConnections[body.id]?.connectionState || connection.state;
        }
        if (state !== "connected" && state !== "ready") {
          return json({ error: "MCP_SERVER_NOT_CONNECTED", state }, 409);
        }
        const discovered = this.mcp.listTools({ serverId: body.id }).some(tool => tool.name === body.name);
        if (!discovered) return json({ error: "MCP_TOOL_NOT_DISCOVERED" }, 404);
        const result = await this.mcp.callTool({
          serverId: body.id,
          name: body.name,
          arguments: body.arguments
        });
        const safeResult = {
          content: Array.isArray(result?.content)
            ? result.content.filter(item => item && item.type === "text" && typeof item.text === "string")
              .slice(0, 8).map(item => ({ type: "text", text: item.text.slice(0, 12000) }))
            : [],
          isError: result?.isError === true
        };
        if (!safeResult.content.length) return json({ ok: false, error: "MCP_TOOL_RETURNED_NO_TEXT" }, 502);
        if (safeResult.isError) return json({ ok: false, error: "MCP_TOOL_RETURNED_ERROR", result: safeResult }, 502);
        return json({ ok: true, result: safeResult });
      } catch (error) {
        const message = error instanceof Error ? error.message.slice(0, 240) : "MCP_TOOL_CALL_FAILED";
        return json({ ok: false, error: message }, 502);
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
