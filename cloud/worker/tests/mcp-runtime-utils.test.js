import test from "node:test";
import assert from "node:assert/strict";
import { isAllowedMcpUrl, validMcpRuntimeConnectRequest, sanitizeDiscoveredMcpTools } from "../mcp-runtime/src/runtime-utils.js";

test("runtime accepts only bounded HTTPS endpoints without embedded credentials", () => {
  const base = { id: "mcp_weather_123", name: "Weather MCP", url: "https://weather.example/mcp", callbackUrl: "https://ma.example/api/mcp/runtime/oauth/callback" };
  assert.equal(validMcpRuntimeConnectRequest(base), true);
  assert.equal(validMcpRuntimeConnectRequest({ ...base, url: "http://weather.example/mcp" }), false);
  assert.equal(validMcpRuntimeConnectRequest({ ...base, url: "https://user:pass@weather.example/mcp" }), false);
  assert.equal(validMcpRuntimeConnectRequest({ ...base, callbackUrl: "https://user:pass@ma.example/callback" }), false);
  assert.equal(validMcpRuntimeConnectRequest({ ...base, id: "bad" }), false);
  assert.equal(isAllowedMcpUrl("https://127.0.0.1/mcp"), false);
  assert.equal(isAllowedMcpUrl("https://[::1]/mcp"), false);
  assert.equal(isAllowedMcpUrl("https://localhost/mcp"), false);
  assert.equal(isAllowedMcpUrl("https://service.internal/mcp"), false);
  assert.equal(isAllowedMcpUrl("https://weather.example/mcp"), true);
});

test("runtime tool discovery bounds and sanitizes untrusted metadata", () => {
  const tools = sanitizeDiscoveredMcpTools([
    { name: "search", description: "Search data", inputSchema: { type: "object", properties: { q: { type: "string" } } }, annotations: { readOnlyHint: true, destructiveHint: false, ignored: "not copied" } },
    { name: "", inputSchema: {} },
    { name: "oversized", inputSchema: { description: "x".repeat(17000) } },
    { name: "bad-schema", inputSchema: "not-an-object" }
  ]);
  assert.equal(tools.length, 1);
  assert.equal(tools[0].name, "search");
  assert.equal(tools[0].annotations.readOnlyHint, true);
  assert.equal("ignored" in tools[0].annotations, false);
});
