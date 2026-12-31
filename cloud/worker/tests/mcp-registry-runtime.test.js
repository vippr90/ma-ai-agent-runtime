import test from "node:test";
import assert from "node:assert/strict";
import { handleMcpRegistryApi } from "../src/mcp-registry.js";

function runtimeEnv({ trustStatus = "approved", connectionStatus = "not_connected" } = {}) {
  const calls = [];
  const db = {
    calls,
    prepare(sql) {
      return {
        bind(...args) {
          calls.push({ sql, args });
          return {
            async first() {
              if (sql.includes("SELECT title, remotes_json, trust_status")) {
                return { title: "Weather MCP", remotes_json: JSON.stringify([{ type: "streamable-http", endpoint: "https://weather.example/mcp" }]), trust_status: trustStatus };
              }
              if (sql.includes("SELECT trust_status, connection_status")) return { trust_status: trustStatus, connection_status: connectionStatus };
              if (sql.includes("SELECT trust_status FROM mcp_registry")) return { trust_status: trustStatus };
              return null;
            },
            async all() { return { results: [] }; },
            async run() { return { success: true, meta: { changes: 1 } }; }
          };
        }
      };
    }
  };
  const runtimeCalls = [];
  const MA_MCP_RUNTIME = {
    idFromName(name) { return "id:" + name; },
    get(id) {
      return {
        async fetch(request) {
          const body = request.method === "POST" ? await request.json() : null;
          runtimeCalls.push({ path: new URL(request.url).pathname, body });
          if (new URL(request.url).pathname.endsWith("/connect")) {
            return Response.json({
              state: "ready",
              tools: [{ name: "weather_lookup", title: "Weather lookup", description: "Get weather", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } }],
              executionEnabled: false
            });
          }
          return Response.json({ removed: true });
        }
      };
    }
  };
  return { DB: db, MA_MCP_RUNTIME, __runtimeCalls: runtimeCalls };
}

function request(path, method = "GET", body) {
  return new Request("https://ma-cloud-workspace.vippr90.workers.dev" + path, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
}

test("only approved MCP servers can be connected", async () => {
  const env = runtimeEnv({ trustStatus: "unverified" });
  const path = "/api/mcp/registry/" + encodeURIComponent("io.github/example-weather") + "/1.2.3/connect";
  const response = await handleMcpRegistryApi(request(path, "POST", {}), env, true);
  assert.equal(response.status, 409);
  assert.equal((await response.json()).error, "MCP_SERVER_NOT_APPROVED");
  assert.equal(env.__runtimeCalls.length, 0);
});

test("approved MCP connection discovers tools but does not execute them", async () => {
  const env = runtimeEnv({ trustStatus: "approved" });
  const path = "/api/mcp/registry/" + encodeURIComponent("io.github/example-weather") + "/1.2.3/connect";
  const response = await handleMcpRegistryApi(request(path, "POST", {}), env, true);
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.state, "ready");
  assert.equal(result.executionEnabled, false);
  assert.ok(env.__runtimeCalls.some(call => call.path.endsWith("/connect") && call.body.url === "https://weather.example/mcp"));
  assert.ok(env.DB.calls.some(call => call.sql.includes("INSERT INTO mcp_registry_tools")));
  assert.ok(env.DB.calls.some(call => call.sql.includes("UPDATE mcp_registry SET connection_status = 'connected'")));
});

test("per-tool approval is stored separately from connection and never enables execution", async () => {
  const env = runtimeEnv({ trustStatus: "approved", connectionStatus: "connected" });
  const path = "/api/mcp/registry/" + encodeURIComponent("io.github/example-weather") + "/1.2.3/tools/weather_lookup/review";
  const response = await handleMcpRegistryApi(request(path, "POST", { approvalStatus: "approved" }), env, true);
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.approvalStatus, "approved");
  assert.equal(result.executionEnabled, false);
  assert.ok(env.DB.calls.some(call => call.sql.includes("UPDATE mcp_registry_tools SET approval_status")));
});

test("blocking a server disconnects its runtime and blocks its tools", async () => {
  const env = runtimeEnv({ trustStatus: "approved", connectionStatus: "connected" });
  const path = "/api/mcp/registry/" + encodeURIComponent("io.github/example-weather") + "/1.2.3/review";
  const response = await handleMcpRegistryApi(request(path, "POST", { trustStatus: "blocked", reason: "Unsafe tool set" }), env, true);
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.connectionStatus, "disabled");
  assert.ok(env.__runtimeCalls.some(call => call.path.endsWith("/disconnect")));
  assert.ok(env.DB.calls.some(call => call.sql.includes("UPDATE mcp_registry_tools SET approval_status = 'blocked'")));
});
