import test from "node:test";
import assert from "node:assert/strict";
import { handleMcpBridge } from "../cloud/worker/src/mcp-bridge.js";

const agent = {
  id: "cred-1",
  agentId: "123e4567-e89b-42d3-a456-426614174000",
  role: "supervisor",
  scopes: ["tasks:dispatch", "tasks:read", "memory:read"]
};
const makeRequest = (message, options = {}) => new Request("https://ma.example/api/mcp", {
  method: options.method || "POST",
  headers: {
    "content-type": options.contentType || "application/json",
    authorization: options.authorization || "Bearer ma_live_test",
    ...(options.protocolVersion ? { "MCP-Protocol-Version": options.protocolVersion } : {})
  },
  body: options.raw ?? JSON.stringify(message)
});
const dependencies = (overrides = {}) => {
  const deps = {
    authenticateAgent: async () => agent,
    hasScope: (identity, scope) => identity.scopes.includes(scope),
    ...overrides
  };
  deps.callApi ||= async (path, method, body, idempotencyKey) => {
    deps.lastCall = { path, method, body, idempotencyKey };
    return Response.json({ accepted: true, path, body });
  };
  return deps;
};

test("MCP initialize negotiates a supported stateless protocol version", async () => {
  const response = await handleMcpBridge(makeRequest({
    jsonrpc: "2.0", id: 1, method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } }
  }), {}, dependencies());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("MCP-Protocol-Version"), "2025-06-18");
  const payload = await response.json();
  assert.equal(payload.result.serverInfo.name, "ma-core-mcp-bridge");
  assert.equal(payload.result.capabilities.tools.listChanged, false);
});

test("MCP tools/list exposes only the fixed MA Core task allowlist", async () => {
  const response = await handleMcpBridge(makeRequest({ jsonrpc: "2.0", id: 2, method: "tools/list" }), {}, dependencies());
  const payload = await response.json();
  assert.deepEqual(payload.result.tools.map(tool => tool.name), [
    "ma_team_dispatch", "ma_tasks_list", "ma_task_get", "ma_task_messages", "ma_memory_search", "ma_team_intelligence", "ma_mcp_tools_list", "ma_mcp_tool_call"
  ]);
});

test("MCP semantic memory search routes bounded query parameters and requires memory scope", async () => {
  const deps = dependencies();
  const response = await handleMcpBridge(makeRequest({
    jsonrpc: "2.0", id: 9, method: "tools/call",
    params: { name: "ma_memory_search", arguments: { query: "tự động làm việc", category: "delivery", limit: 5 } }
  }), {}, deps);
  assert.equal((await response.json()).result.isError, false);
  assert.equal(deps.lastCall.path, "/api/memory/search?q=t%E1%BB%B1+%C4%91%E1%BB%99ng+l%C3%A0m+vi%E1%BB%87c&limit=5&category=delivery");
  assert.equal(deps.lastCall.method, "GET");

  const denied = await handleMcpBridge(makeRequest({
    jsonrpc: "2.0", id: 10, method: "tools/call",
    params: { name: "ma_memory_search", arguments: { query: "memory" } }
  }), {}, dependencies({ hasScope: (identity, scope) => scope !== "memory:read" && identity.scopes.includes(scope) }));
  assert.equal((await denied.json()).result.isError, true);
});
 
test("MCP dispatch forwards a bounded objective and stable idempotency key", async () => {
  const deps = dependencies();
  const response = await handleMcpBridge(makeRequest({
    jsonrpc: "2.0", id: "dispatch-1", method: "tools/call",
    params: { name: "ma_team_dispatch", arguments: { objective: "Review MA Core security", title: "Security review" } }
  }), {}, deps);
  const payload = await response.json();
  assert.equal(payload.result.isError, false);
  assert.equal(deps.lastCall.path, "/api/team/dispatch");
  assert.equal(deps.lastCall.method, "POST");
  assert.equal(deps.lastCall.body.objective, "Review MA Core security");
  assert.match(deps.lastCall.idempotencyKey, /^mcp-123e4567-e89b-42d3-a456-426614174000-dispatch-1$/);
});

test("MCP task reads are routed only to approved read endpoints", async () => {
  const deps = dependencies();
  const taskId = "123e4567-e89b-42d3-a456-426614174000";
  const response = await handleMcpBridge(makeRequest({
    jsonrpc: "2.0", id: 3, method: "tools/call",
    params: { name: "ma_task_get", arguments: { taskId } }
  }), {}, deps);
  assert.equal((await response.json()).result.isError, false);
  assert.equal(deps.lastCall.path, "/api/tasks/" + taskId);
  assert.equal(deps.lastCall.method, "GET");
});

test("MCP rejects missing credentials and non-supervisor or under-scoped agents", async () => {
  const deniedAuth = await handleMcpBridge(makeRequest({ jsonrpc: "2.0", id: 1, method: "tools/list" }), {}, dependencies({
    authenticateAgent: async () => null
  }));
  assert.equal(deniedAuth.status, 401);

  const deniedRole = await handleMcpBridge(makeRequest({ jsonrpc: "2.0", id: 2, method: "tools/list" }), {}, dependencies({
    authenticateAgent: async () => ({ ...agent, role: "worker" })
  }));
  assert.equal(deniedRole.status, 403);

  const deniedScope = await handleMcpBridge(makeRequest({ jsonrpc: "2.0", id: 3, method: "tools/list" }), {}, dependencies({
    hasScope: () => false
  }));
  assert.equal(deniedScope.status, 403);
});

test("MCP rejects unknown tools and invalid arguments without calling internal APIs", async () => {
  const deps = dependencies();
  const unknown = await handleMcpBridge(makeRequest({
    jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "arbitrary_http", arguments: {} }
  }), {}, deps);
  assert.equal((await unknown.json()).result.isError, true);

  const invalid = await handleMcpBridge(makeRequest({
    jsonrpc: "2.0", id: 2, method: "tools/call",
    params: { name: "ma_task_get", arguments: { taskId: "../../admin" } }
  }), {}, deps);
  assert.equal((await invalid.json()).result.isError, true);
  assert.equal(deps.lastCall, undefined);
});

test("MCP enforces JSON content type, body size and JSON-RPC request shape", async () => {
  const wrongType = await handleMcpBridge(makeRequest({}, { contentType: "text/plain" }), {}, dependencies());
  assert.equal(wrongType.status, 415);

  const malformed = await handleMcpBridge(makeRequest({}, { raw: "{" }), {}, dependencies());
  assert.equal(malformed.status, 400);
  assert.equal((await malformed.json()).error.code, -32700);

  const invalid = await handleMcpBridge(makeRequest({ method: "tools/list", id: 1 }), {}, dependencies());
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).error.code, -32600);

  const oversized = await handleMcpBridge(makeRequest({}, { raw: "x".repeat(70 * 1024) }), {}, dependencies());
  assert.equal(oversized.status, 413);
});
