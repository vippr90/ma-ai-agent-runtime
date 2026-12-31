import test from "node:test";
import assert from "node:assert/strict";
import { handlePublicMcp } from "../src/mcp-public.js";

async function rpc(payload, headers = {}, fetchImpl = fetch) {
  return handlePublicMcp(new Request("https://ma.example/api/mcp/public", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(payload)
  }), {}, fetchImpl);
}
async function body(response) { return response.json(); }

test("public MCP initializes without credentials", async () => {
  const response = await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("MCP-Protocol-Version"), "2025-06-18");
  assert.equal((await body(response)).result.serverInfo.name, "ma-core-mcp-public");
});

test("public MCP lists only the safe status tool", async () => {
  const response = await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  const data = await body(response);
  assert.deepEqual(data.result.tools.map(tool => tool.name), ["ma_public_status", "ma_mcp_registry_search"]);
  assert.equal(data.result.tools[0].annotations.readOnlyHint, true);
  assert.equal(data.result.tools[1].annotations.readOnlyHint, true);
  assert.equal(data.result.tools[1].annotations.openWorldHint, true);
});

test("public status call returns no private data", async () => {
  const response = await rpc({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "ma_public_status", arguments: {} } });
  const result = (await body(response)).result;
  const status = JSON.parse(result.content[0].text);
  assert.equal(status.status, "available");
  assert.equal(status.access, "anonymous-read-only");
  assert.equal("tasks" in status, false);
  assert.equal("memory" in status, false);
});

test("public endpoint rejects dispatch and private tools", async () => {
  const response = await rpc({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "ma_team_dispatch", arguments: { objective: "run arbitrary work" } } });
  assert.equal((await body(response)).result.isError, true);
});

test("public endpoint rejects GET and non-JSON requests", async () => {
  const get = await handlePublicMcp(new Request("https://ma.example/api/mcp/public"));
  assert.equal(get.status, 405);
  const text = await handlePublicMcp(new Request("https://ma.example/api/mcp/public", { method: "POST", body: "{}" }));
  assert.equal(text.status, 415);
});

test("public endpoint rejects oversized payloads", async () => {
  const payload = JSON.stringify({ jsonrpc: "2.0", id: 5, method: "ping", padding: "x".repeat(17 * 1024) });
  const response = await handlePublicMcp(new Request("https://ma.example/api/mcp/public", {
    method: "POST", headers: { "content-type": "application/json" }, body: payload
  }));
  assert.equal(response.status, 413);
});

test("public endpoint rejects unsupported protocol versions", async () => {
  const response = await rpc({ jsonrpc: "2.0", id: 6, method: "ping" }, { "MCP-Protocol-Version": "2099-01-01" });
  assert.equal(response.status, 400);
});

test("public registry search returns sanitized official metadata without credentials", async () => {
  let requested;
  const mockFetch = async (url, init) => {
    requested = { url: String(url), init };
    return new Response(JSON.stringify({ servers: [
      { server: { name: "io.example/weather", title: "Weather", description: "Public weather data", version: "1.0.0", remotes: [{ type: "streamable-http", url: "https://weather.example/mcp?token=should-not-leak" }] }, _meta: { "io.modelcontextprotocol.registry/official": { status: "active" } } },
      { server: { name: "io.example/removed", version: "0.1.0", remotes: [] }, _meta: { "io.modelcontextprotocol.registry/official": { status: "deleted" } } }
    ] }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const response = await rpc({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "ma_mcp_registry_search", arguments: { query: "weather", limit: 3 } } }, {}, mockFetch);
  const payload = await body(response);
  const result = JSON.parse(payload.result.content[0].text);
  assert.equal(result.ok, true);
  assert.equal(result.count, 1);
  assert.equal(result.results[0].name, "io.example/weather");
  assert.equal(result.results[0].remotes[0].endpoint, "https://weather.example/mcp");
  assert.equal(JSON.stringify(result).includes("should-not-leak"), false);
  assert.match(requested.url, /^https:\/\/registry\.modelcontextprotocol\.io\/v0\.1\/servers\?/);
  assert.equal(new URL(requested.url).searchParams.get("version"), "latest");
  assert.equal(new URL(requested.url).searchParams.get("search"), "weather");
});

test("public registry search rejects invalid arguments and never fetches", async () => {
  let called = false;
  const mockFetch = async () => { called = true; throw new Error("must not run"); };
  const response = await rpc({ jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "ma_mcp_registry_search", arguments: { query: "x", limit: 100 } } }, {}, mockFetch);
  assert.equal((await body(response)).result.isError, true);
  assert.equal(called, false);
});

test("public registry search handles upstream failure safely", async () => {
  const response = await rpc({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "ma_mcp_registry_search", arguments: { query: "weather" } } }, {}, async () => new Response("private upstream detail", { status: 503 }));
  const payload = await body(response);
  assert.equal(payload.result.isError, true);
  assert.equal(JSON.parse(payload.result.content[0].text).error, "REGISTRY_UPSTREAM_ERROR");
  assert.equal(payload.result.content[0].text.includes("private upstream detail"), false);
});
