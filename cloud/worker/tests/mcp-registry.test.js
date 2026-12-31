import test from "node:test";
import assert from "node:assert/strict";
import { handleMcpRegistryApi } from "../src/mcp-registry.js";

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
