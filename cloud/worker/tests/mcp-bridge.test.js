import test from "node:test";
import assert from "node:assert/strict";
import { handleMcpBridge } from "../src/mcp-bridge.js";

function request(message) {
  return new Request("https://ma.example/api/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer test-agent-token" },
    body: JSON.stringify(message)
  });
}

const identity = { id: "credential-1", agentId: "agent-1", role: "supervisor", scopes: ["tasks:dispatch", "tasks:read", "tools:invoke"] };
const authenticateAgent = async () => identity;
const hasScope = (user, scope) => user.scopes.includes(scope);

test("private MCP bridge lists the governed external MCP tools", async () => {
  const response = await handleMcpBridge(request({
    jsonrpc: "2.0", id: 1, method: "tools/list", params: {}
  }), {}, { authenticateAgent, hasScope, callApi: async () => new Response("{}") });
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.ok(result.result.tools.some(tool => tool.name === "ma_mcp_tools_list"));
  assert.ok(result.result.tools.some(tool => tool.name === "ma_mcp_tool_call"));
  assert.equal(result.result.tools.find(tool => tool.name === "ma_mcp_tool_call").annotations.readOnlyHint, true);
});

test("private MCP bridge forwards approved MCP catalog requests with the caller credential", async () => {
  let captured;
  const response = await handleMcpBridge(request({
    jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "ma_mcp_tools_list", arguments: {} }
  }), {}, {
    authenticateAgent, hasScope,
    callApi: async (path, method, body) => {
      captured = { path, method, body };
      return new Response(JSON.stringify({ tools: [{ serverName: "com.twilio/docs", toolName: "twilio__search" }] }), { status: 200 });
    }
  });
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(captured, { path: "/api/mcp/tools", method: "GET", body: undefined });
  assert.match(result.result.content[0].text, /twilio__search/);
});

test("private MCP bridge forwards remote tool calls through the governance endpoint", async () => {
  let captured;
  const args = {
    serverName: "com.twilio/docs", version: "unversioned", toolName: "twilio__search",
    arguments: { query: "Twilio SMS documentation", source: "docs", limit: 3 }
  };
  const response = await handleMcpBridge(request({
    jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "ma_mcp_tool_call", arguments: args }
  }), {}, {
    authenticateAgent, hasScope,
    callApi: async (path, method, body) => {
      captured = { path, method, body };
      return new Response(JSON.stringify({ toolName: "twilio__search", executionEnabled: true }), { status: 200 });
    }
  });
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(captured, { path: "/api/mcp/tools/call", method: "POST", body: args });
  assert.match(result.result.content[0].text, /twilio__search/);
});

test("private MCP bridge rejects malformed remote tool call arguments before forwarding", async () => {
  let forwarded = false;
  const response = await handleMcpBridge(request({
    jsonrpc: "2.0", id: 4, method: "tools/call",
    params: { name: "ma_mcp_tool_call", arguments: { serverName: "com.twilio/docs", version: "unversioned", toolName: "twilio__search", arguments: [] } }
  }), {}, {
    authenticateAgent, hasScope,
    callApi: async () => { forwarded = true; return new Response("{}"); }
  });
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.result.isError, true);
  assert.equal(forwarded, false);
});

test("private MCP bridge requires tools:invoke scope for external MCP operations", async () => {
  let forwarded = false;
  const response = await handleMcpBridge(request({
    jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "ma_mcp_tools_list", arguments: {} }
  }), {}, {
    authenticateAgent: async () => ({ ...identity, scopes: ["tasks:dispatch", "tasks:read"] }),
    hasScope,
    callApi: async () => { forwarded = true; return new Response("{}"); }
  });
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.result.isError, true);
  assert.equal(forwarded, false);
});
