import test from "node:test";
import assert from "node:assert/strict";
import { handlePublicMcp } from "../src/mcp-public.js";

async function rpc(payload, headers = {}) {
  return handlePublicMcp(new Request("https://ma.example/api/mcp/public", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(payload)
  }));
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
  assert.deepEqual(data.result.tools.map(tool => tool.name), ["ma_public_status"]);
  assert.equal(data.result.tools[0].annotations.readOnlyHint, true);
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
