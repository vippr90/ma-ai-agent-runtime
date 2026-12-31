import test from "node:test";
import assert from "node:assert/strict";
import { handlePublicMcp } from "../src/mcp-public.js";

async function rpc(payload, headers = {}, fetchImpl = fetch, env = {}) {
  return handlePublicMcp(new Request("https://ma.example/api/mcp/public", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(payload)
  }), env, fetchImpl);
}

function rateDb(initialCount = 0) {
  let count = initialCount;
  return {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async first() {
              if (sql.includes("INSERT INTO public_mcp_rate_limits")) return { request_count: ++count };
              return null;
            },
            async run() { return { success: true }; }
          };
        }
      };
    },
    get count() { return count; }
  };
}
async function body(response) { return response.json(); }

test("public MCP initializes without credentials", async () => {
  const response = await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("MCP-Protocol-Version"), "2025-06-18");
  const initialized = (await body(response)).result;
  assert.equal(initialized.serverInfo.name, "ma-core-mcp-public");
  assert.match(initialized.instructions, /ma_mcp_registry_search/);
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
  assert.deepEqual(status.exposedTools, ["ma_public_status", "ma_mcp_registry_search"]);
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
  const response = await rpc({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "ma_mcp_registry_search", arguments: { query: "weather", limit: 3 } } }, { "cf-connecting-ip": "203.0.113.9" }, mockFetch, { DB: rateDb() });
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
  const response = await rpc({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "ma_mcp_registry_search", arguments: { query: "weather" } } }, { "cf-connecting-ip": "203.0.113.10" }, async () => new Response("private upstream detail", { status: 503 }), { DB: rateDb() });
  const payload = await body(response);
  assert.equal(payload.result.isError, true);
  assert.equal(JSON.parse(payload.result.content[0].text).error, "REGISTRY_UPSTREAM_ERROR");
  assert.equal(payload.result.content[0].text.includes("private upstream detail"), false);
});

test("registry search requires at least three characters", async () => {
  let called = false;
  const response = await rpc({ jsonrpc: "2.0", id: 10, method: "tools/call", params: { name: "ma_mcp_registry_search", arguments: { query: "ab" } } }, {}, async () => { called = true; });
  assert.equal((await body(response)).result.isError, true);
  assert.equal(called, false);
});

test("registry search enforces per-client D1 rate limit", async () => {
  let upstreamCalled = false;
  const response = await rpc({ jsonrpc: "2.0", id: 11, method: "tools/call", params: { name: "ma_mcp_registry_search", arguments: { query: "weather" } } }, { "cf-connecting-ip": "203.0.113.11" }, async () => { upstreamCalled = true; }, { DB: rateDb(15) });
  const result = JSON.parse((await body(response)).result.content[0].text);
  assert.equal(result.error, "RATE_LIMITED");
  assert.equal(upstreamCalled, false);
});

test("registry search fails closed when D1 limiter is unavailable", async () => {
  let upstreamCalled = false;
  const response = await rpc({ jsonrpc: "2.0", id: 12, method: "tools/call", params: { name: "ma_mcp_registry_search", arguments: { query: "weather" } } }, {}, async () => { upstreamCalled = true; }, {});
  const result = JSON.parse((await body(response)).result.content[0].text);
  assert.equal(result.error, "RATE_LIMIT_UNAVAILABLE");
  assert.equal(upstreamCalled, false);
});
