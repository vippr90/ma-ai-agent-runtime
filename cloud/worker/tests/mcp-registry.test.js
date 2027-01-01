import test from "node:test";
import assert from "node:assert/strict";
import { handleMcpRegistryApi, handleMcpToolCall, handleMcpToolCatalog } from "../src/mcp-registry.js";

function mockDb({ trustStatus = "unverified", rows = [] } = {}) {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      const statement = args => {
        calls.push({ sql, args });
        return {
          async run() { return { success: true, meta: { changes: 1 } }; },
          async first() {
            if (sql.includes("SELECT trust_status")) return { trust_status: trustStatus, connection_status: "not_connected" };
            return null;
          },
          async all() { return { results: rows }; }
        };
      };
      return {
        bind: (...args) => statement(args),
        async all() { calls.push({ sql, args: [] }); return { results: rows }; }
      };
    }
  };
}

function request(path, method = "GET", body) {
  return new Request("https://ma.example" + path, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
}

const activePayload = {
  server: {
    name: "io.github/example-weather",
    version: "1.2.3",
    title: "Weather MCP",
    description: "Weather information",
    remotes: [
      { type: "streamable-http", url: "https://weather.example/mcp?token=must-not-persist#fragment" },
      { type: "streamable-http", url: "http://insecure.example/mcp" },
      { type: "streamable-http", url: "https://user:pass@private.example/mcp" },
      { type: "stdio", url: "https://local.example/mcp" },
      { type: "streamable-http", url: "https://127.0.0.1/mcp" },
      { type: "streamable-http", url: "https://localhost/mcp" },
      { type: "streamable-http", url: "https://[::1]/mcp" }
    ]
  },
  _meta: { "io.modelcontextprotocol.registry/official": { status: "active" } }
};

test("private MCP registry rejects non-admin callers", async () => {
  let fetched = false;
  const response = await handleMcpRegistryApi(request("/api/mcp/registry/import", "POST", { serverName: "io.github/example-weather" }), { DB: mockDb() }, false, async () => { fetched = true; });
  assert.equal(response.status, 403);
  assert.equal(fetched, false);
});

test("registry import fetches only official metadata and stores sanitized HTTPS remotes", async () => {
  const DB = mockDb();
  let requestedUrl = "";
  const response = await handleMcpRegistryApi(
    request("/api/mcp/registry/import", "POST", { serverName: "io.github/example-weather" }),
    { DB }, true,
    async url => {
      requestedUrl = String(url);
      return new Response(JSON.stringify(activePayload), { status: 200, headers: { "content-type": "application/json" } });
    }
  );
  const result = await response.json();
  assert.equal(response.status, 201);
  assert.equal(result.trustStatus, "unverified");
  assert.equal(result.connectionStatus, "not_connected");
  assert.match(requestedUrl, /^https:\/\/registry\.modelcontextprotocol\.io\/v0\.1\/servers\/io\.github%2Fexample-weather\/versions\/latest$/);
  const insert = DB.calls.find(call => call.sql.includes("INSERT INTO mcp_registry"));
  assert.ok(insert);
  const remotesArg = insert.args.find(value => typeof value === "string" && value.includes("weather.example"));
  assert.ok(remotesArg, JSON.stringify(insert.args));
  const storedRemotes = JSON.parse(remotesArg);
  assert.deepEqual(storedRemotes, [{ type: "streamable-http", endpoint: "https://weather.example/mcp" }]);
  assert.equal(JSON.stringify(storedRemotes).includes("must-not-persist"), false);
});

test("registry import rejects arbitrary URLs and malformed names before fetching", async () => {
  let fetched = false;
  const DB = mockDb();
  const response = await handleMcpRegistryApi(request("/api/mcp/registry/import", "POST", { serverName: "https://evil.example/mcp" }), { DB }, true, async () => { fetched = true; });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "INVALID_SERVER_NAME");
  assert.equal(fetched, false);
});

test("registry import refuses inactive official entries", async () => {
  const DB = mockDb();
  const response = await handleMcpRegistryApi(
    request("/api/mcp/registry/import", "POST", { serverName: "io.github/example-weather" }),
    { DB }, true,
    async () => new Response(JSON.stringify({ ...activePayload, _meta: { "io.modelcontextprotocol.registry/official": { status: "deleted" } } }), { status: 200 })
  );
  assert.equal(response.status, 409);
  assert.equal((await response.json()).error, "MCP_SERVER_NOT_ACTIVE_OR_IDENTITY_MISMATCH");
  assert.equal(DB.calls.some(call => call.sql.includes("INSERT INTO mcp_registry")), false);
});

test("registry listing parses remotes and exposes the disconnected policy", async () => {
  const DB = mockDb({ rows: [{
    server_name: "io.github/example-weather", version: "1.2.3", title: "Weather MCP",
    description: "Weather information", remotes_json: JSON.stringify([{ type: "streamable-http", endpoint: "https://weather.example/mcp" }]),
    source_url: "https://registry.modelcontextprotocol.io", manifest_hash: "abc",
    trust_status: "unverified", review_reason: null, reviewed_at: null, discovered_at: "2027-01-01T00:00:00.000Z",
    updated_at: "2027-01-01T00:00:00.000Z", connection_status: "not_connected"
  }] });
  const response = await handleMcpRegistryApi(request("/api/mcp/registry"), { DB }, true);
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.servers[0].remotes[0].endpoint, "https://weather.example/mcp");
  assert.equal("remotes_json" in result.servers[0], false);
  assert.match(result.policy, /all entries remain disconnected/);
});

test("admin review changes trust metadata but never connects the MCP server", async () => {
  const DB = mockDb();
  const path = "/api/mcp/registry/" + encodeURIComponent("io.github/example-weather") + "/1.2.3/review";
  const response = await handleMcpRegistryApi(request(path, "POST", { trustStatus: "approved", reason: "Metadata reviewed" }), { DB }, true);
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.trustStatus, "approved");
  assert.equal(result.connectionStatus, "not_connected");
  assert.match(result.note, /does not connect to or execute/);
  assert.ok(DB.calls.some(call => call.sql.includes("UPDATE mcp_registry SET trust_status")));
});

test("registry review rejects unsafe states", async () => {
  const DB = mockDb();
  const path = "/api/mcp/registry/" + encodeURIComponent("io.github/example-weather") + "/1.2.3/review";
  const response = await handleMcpRegistryApi(request(path, "POST", { trustStatus: "connected" }), { DB }, true);
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "INVALID_REVIEW");
});


test("curated import accepts only a fixed first-party server and leaves it unverified", async () => {
  const DB = mockDb();
  let fetched = false;
  const response = await handleMcpRegistryApi(
    request("/api/mcp/registry/import-curated", "POST", { catalogId: "twilio-docs" }),
    { DB }, true,
    async () => { fetched = true; throw new Error("curated import must not fetch arbitrary URLs"); }
  );
  const result = await response.json();
  assert.equal(response.status, 201);
  assert.equal(result.serverName, "com.twilio/docs");
  assert.equal(result.version, "unversioned");
  assert.equal(result.sourceType, "curated-first-party");
  assert.equal(result.trustStatus, "unverified");
  assert.equal(result.connectionStatus, "not_connected");
  assert.equal(result.executionEnabled, false);
  assert.equal(fetched, false);
  const insert = DB.calls.find(call => call.sql.includes("INSERT INTO mcp_registry"));
  assert.ok(insert);
  const remotesArg = insert.args.find(value => typeof value === "string" && value.includes("mcp.twilio.com"));
  assert.ok(remotesArg);
  assert.deepEqual(JSON.parse(remotesArg), [{ type: "streamable-http", endpoint: "https://mcp.twilio.com/docs" }]);
  assert.ok(insert.args.includes("https://www.twilio.com/docs/ai/mcp"));
});

test("curated import rejects unknown IDs and arbitrary endpoint fields", async () => {
  const DB = mockDb();
  const unknown = await handleMcpRegistryApi(
    request("/api/mcp/registry/import-curated", "POST", { catalogId: "unknown" }),
    { DB }, true
  );
  assert.equal(unknown.status, 404);
  const injected = await handleMcpRegistryApi(
    request("/api/mcp/registry/import-curated", "POST", { catalogId: "twilio-docs", url: "https://evil.example/mcp" }),
    { DB }, true
  );
  assert.equal(injected.status, 400);
  assert.equal(DB.calls.some(call => call.sql.includes("INSERT INTO mcp_registry")), false);
});


function executionDb({ server = { trust_status: "approved", connection_status: "connected" }, tool = {
  approval_status: "approved",
  annotations_json: JSON.stringify({ readOnlyHint: true, destructiveHint: false, openWorldHint: false }),
  input_schema_json: JSON.stringify({
    type: "object",
    properties: { query: { type: "string", minLength: 3, maxLength: 200 }, limit: { type: "integer", minimum: 1, maximum: 10 } },
    required: ["query"]
  })
} } = {}) {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      return {
        bind: (...args) => ({
          async first() {
            calls.push({ sql, args });
            if (sql.includes("SELECT trust_status, connection_status")) return server;
            if (sql.includes("SELECT input_schema_json")) return tool;
            return null;
          },
          async run() { calls.push({ sql, args }); return { success: true, meta: { changes: 1 } }; },
          async all() { calls.push({ sql, args }); return { results: [] }; }
        })
      };
    }
  };
}

function runtimeBinding({ result = { content: [{ type: "text", text: "Twilio documentation result" }], isError: false } } = {}) {
  const calls = [];
  return {
    calls,
    MA_MCP_RUNTIME: {
      idFromName: name => name,
      get: id => ({
        async fetch(request) {
          const body = await request.json();
          calls.push({ id, path: new URL(request.url).pathname, body });
          return new Response(JSON.stringify({ ok: true, result }), { status: 200 });
        }
      })
    }
  };
}

test("MCP tool execution requires explicit tools:invoke scope", async () => {
  const DB = executionDb();
  const env = runtimeBinding();
  env.DB = DB;
  const response = await handleMcpToolCall(
    request("/api/mcp/tools/call", "POST", { serverName: "com.twilio/docs", version: "unversioned", toolName: "twilio__search", arguments: { query: "SMS API" } }),
    env,
    { identity: { scopes: [] } }
  );
  assert.equal(response.status, 403);
  assert.equal(env.calls.length, 0);
});

test("MCP tool execution fails closed for unapproved server, tool, or non-read-only annotations", async () => {
  const payload = { serverName: "com.twilio/docs", version: "unversioned", toolName: "twilio__search", arguments: { query: "SMS API" } };
  for (const [server, tool, expected] of [
    [{ trust_status: "unverified", connection_status: "connected" }, undefined, "MCP_SERVER_NOT_READY"],
    [{ trust_status: "approved", connection_status: "not_connected" }, undefined, "MCP_SERVER_NOT_READY"],
    [undefined, { approval_status: "pending", annotations_json: '{"readOnlyHint":true}', input_schema_json: '{"type":"object","properties":{"query":{"type":"string"}},"required":["query"]}' }, "MCP_TOOL_NOT_APPROVED"],
    [undefined, { approval_status: "approved", annotations_json: '{"readOnlyHint":false,"destructiveHint":false,"openWorldHint":false}', input_schema_json: '{"type":"object","properties":{"query":{"type":"string"}},"required":["query"]}' }, "MCP_TOOL_NOT_READ_ONLY"]
  ]) {
    const DB = executionDb({ ...(server ? { server } : {}), ...(tool ? { tool } : {}) });
    const env = runtimeBinding(); env.DB = DB;
    const response = await handleMcpToolCall(request("/api/mcp/tools/call", "POST", payload), env, { identity: { scopes: ["tools:invoke"] } });
    assert.equal((await response.json()).error, expected);
    assert.equal(env.calls.length, 0);
  }
});

test("MCP tool execution validates arguments against the stored JSON schema", async () => {
  const DB = executionDb();
  const env = runtimeBinding(); env.DB = DB;
  const response = await handleMcpToolCall(
    request("/api/mcp/tools/call", "POST", { serverName: "com.twilio/docs", version: "unversioned", toolName: "twilio__search", arguments: { query: "x", surprise: true } }),
    env,
    { identity: { scopes: ["tools:invoke"] } }
  );
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "MCP_TOOL_ARGUMENTS_INVALID");
  assert.equal(env.calls.length, 0);
});

test("MCP tool execution rejects malformed stored JSON Schema instead of ignoring invalid required rules", async () => {
  const DB = executionDb({ tool: {
    approval_status: "approved",
    annotations_json: '{"readOnlyHint":true,"destructiveHint":false,"openWorldHint":false}',
    input_schema_json: '{"type":"object","properties":{"query":{"type":"string"}},"required":"query"}'
  } });
  const env = runtimeBinding(); env.DB = DB;
  const response = await handleMcpToolCall(
    request("/api/mcp/tools/call", "POST", { serverName: "com.twilio/docs", version: "unversioned", toolName: "twilio__search", arguments: { query: "Twilio docs" } }),
    env,
    { identity: { scopes: ["tools:invoke"] } }
  );
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "MCP_TOOL_ARGUMENTS_INVALID");
  assert.equal(env.calls.length, 0);
});

test("MCP tool execution calls only the approved runtime tool and records the outcome", async () => {
  const DB = executionDb();
  const env = runtimeBinding(); env.DB = DB;
  const response = await handleMcpToolCall(
    request("/api/mcp/tools/call", "POST", { serverName: "com.twilio/docs", version: "unversioned", toolName: "twilio__search", arguments: { query: "Twilio SMS API", limit: 3 } }),
    env,
    { identity: { agentId: "agent-1", scopes: ["tools:invoke"] } }
  );
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.executionEnabled, true);
  assert.equal(result.policy, "approved-read-only-tool");
  assert.equal(env.calls.length, 1);
  assert.equal(env.calls[0].path, "/call-tool");
  assert.equal(env.calls[0].body.name, "twilio__search");
  assert.ok(DB.calls.some(call => call.args.includes("mcp.tool_call.succeeded")));
});

test("MCP tool execution rejects non-object and oversized argument payloads", async () => {
  const DB = executionDb();
  const env = runtimeBinding(); env.DB = DB;
  const base = { serverName: "com.twilio/docs", version: "unversioned", toolName: "twilio__search" };
  const invalid = await handleMcpToolCall(request("/api/mcp/tools/call", "POST", { ...base, arguments: [] }), env, { isAdmin: true });
  assert.equal(invalid.status, 400);
  const oversized = await handleMcpToolCall(request("/api/mcp/tools/call", "POST", { ...base, arguments: { query: "x".repeat(17000) } }), env, { isAdmin: true });
  assert.equal(oversized.status, 413);
  assert.equal(env.calls.length, 0);
});

test("MCP tool catalog lists only approved, connected, read-only tools", async () => {
  const DB = mockDb({ rows: [
    { server_name: "com.twilio/docs", version: "unversioned", server_title: "Twilio Docs", tool_name: "twilio__search", title: "Search", description: "Search public docs", input_schema_json: '{"type":"object","properties":{"query":{"type":"string"}},"required":["query"]}', annotations_json: '{"readOnlyHint":true,"destructiveHint":false,"openWorldHint":false}' },
    { server_name: "com.example/write", version: "1", server_title: "Example", tool_name: "write_file", title: "Write", description: "Writes files", input_schema_json: '{"type":"object"}', annotations_json: '{"readOnlyHint":false,"destructiveHint":true,"openWorldHint":true}' }
  ] });
  const response = await handleMcpToolCatalog(
    request("/api/mcp/tools"),
    { DB },
    { identity: { scopes: ["tools:invoke"] } }
  );
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.count, 1);
  assert.equal(result.tools[0].toolName, "twilio__search");
  assert.equal(result.executionEnabled, true);
});

test("MCP tool catalog requires tools:invoke scope", async () => {
  const response = await handleMcpToolCatalog(
    request("/api/mcp/tools"),
    { DB: mockDb() },
    { identity: { scopes: [] } }
  );
  assert.equal(response.status, 403);
});
