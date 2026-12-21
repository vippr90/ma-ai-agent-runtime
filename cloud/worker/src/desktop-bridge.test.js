import test from "node:test";
import assert from "node:assert/strict";
import { handleDesktopBridge } from "./desktop-bridge.js";

const adminHeaders = { authorization: "Bearer test-admin-secret", "content-type": "application/json" };
const deviceId = "123e4567-e89b-42d3-a456-426614174000";
const commandId = "123e4567-e89b-42d3-a456-426614174001";

function fakeEnv() {
  const statements = [];
  let observationRow = null;
  const DB = {
    prepare(sql) {
      return {
        bind(...params) {
          statements.push({ sql, params });
          return {
            async first() {
              if (sql.includes("SELECT id, status FROM desktop_bridge_devices WHERE token_hash")) return { id: deviceId, status: "active" };
              if (sql.includes("SELECT id FROM desktop_bridge_commands WHERE id")) return { id: commandId };
              if (sql.includes("SELECT id, mime_type, image_base64, metadata_json, byte_length, created_at FROM desktop_bridge_observations")) return observationRow;
              if (sql.includes("SELECT id FROM desktop_bridge_devices WHERE id")) return { id: deviceId };
              if (sql.includes("SELECT id, tool_name, arguments_json FROM desktop_bridge_commands")) {
                return { id: commandId, tool_name: "desktop_observe", arguments_json: "{}" };
              }
              return null;
            },
            async all() { return { results: [] }; },
            async run() {
              if (sql.includes("INSERT INTO desktop_bridge_observations")) observationRow = { id: params[0], mime_type: "image/jpeg", image_base64: params[3], metadata_json: params[4], byte_length: params[5], created_at: params[6] };
              return { meta: { changes: 1 } };
            }
          };
        }
      };
    }
  };
  return { env: { MA_ADMIN_TOKEN: "test-admin-secret", DB }, statements };
}

test("admin endpoints reject unauthenticated requests", async () => {
  const { env } = fakeEnv();
  const response = await handleDesktopBridge(new Request("https://ma.test/api/desktop-bridge/devices"), env);
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: "ADMIN_UNAUTHORIZED" });
});

test("unknown paths are left to the main Worker router", async () => {
  const { env } = fakeEnv();
  const response = await handleDesktopBridge(new Request("https://ma.test/api/health"), env);
  assert.equal(response, null);
});

test("paired device can poll and return an allowlisted DeskDive command result", async () => {
  const { env, statements } = fakeEnv();
  const created = await handleDesktopBridge(new Request("https://ma.test/api/desktop-bridge/devices", {
    method: "POST", headers: adminHeaders, body: JSON.stringify({ name: "test-pc" })
  }), env);
  assert.equal(created.status, 201);
  const createdData = await created.json();
  assert.match(createdData.token, /^ma_desktop_[0-9a-f-]{36}\.[0-9a-f]{64}$/);
  assert.equal(createdData.device.name, "test-pc");

  const queued = await handleDesktopBridge(new Request("https://ma.test/api/desktop-bridge/commands", {
    method: "POST", headers: adminHeaders,
    body: JSON.stringify({ deviceId, tool: "desktop_observe", arguments: {} })
  }), env);
  assert.equal(queued.status, 201);
  assert.equal((await queued.json()).command.status, "queued");

  const agentHeaders = { authorization: "Bearer " + createdData.token };
  const next = await handleDesktopBridge(new Request("https://ma.test/api/desktop-bridge/agent/next", { headers: agentHeaders }), env);
  assert.equal(next.status, 200);
  assert.equal((await next.json()).command.tool, "desktop_observe");

  const result = await handleDesktopBridge(new Request("https://ma.test/api/desktop-bridge/agent/result", {
    method: "POST", headers: { ...agentHeaders, "content-type": "application/json" },
    body: JSON.stringify({ id: commandId, status: "completed", result: { ok: true } })
  }), env);
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { ok: true });

  const tokenInsert = statements.find(x => x.sql.includes("INSERT INTO desktop_bridge_devices"));
  assert.ok(tokenInsert);
  assert.notEqual(tokenInsert.params[2], createdData.token);
  assert.ok(statements.some(x => x.sql.includes("UPDATE desktop_bridge_devices SET last_seen_at")));
});

test("admin cannot enqueue an unapproved tool name", async () => {
  const { env } = fakeEnv();
  const response = await handleDesktopBridge(new Request("https://ma.test/api/desktop-bridge/commands", {
    method: "POST", headers: adminHeaders,
    body: JSON.stringify({ deviceId, tool: "run_shell", arguments: { command: "whoami" } })
  }), env);
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "INVALID_COMMAND" });
});

test("one-time pairing validates and atomically consumes an unexpired pairing window", async () => {
  const statements = [];
  const DB = {
    prepare(sql) {
      return {
        bind(...params) {
          statements.push({ sql, params });
          return {
            async first() {
              if (sql.includes("UPDATE desktop_bridge_pairing_state") && sql.includes("RETURNING id")) return { id: 1 };
              if (sql.includes("UPDATE desktop_bridge_pairing_codes") && sql.includes("RETURNING id")) return { id: "pair-code-1" };
              return null;
            },
            async run() { return { meta: { changes: 1 } }; },
            async all() { return { results: [] }; }
          };
        }
      };
    }
  };
  const env = { DB, MA_DESKTOP_PAIR_TOKEN: "test-pair-token" };
  const response = await handleDesktopBridge(new Request("https://ma.test/api/desktop-bridge/pair", {
    method: "POST",
    headers: { authorization: "Bearer test-pair-token", "content-type": "application/json" },
    body: JSON.stringify({ name: "test-pc" })
  }), env);
  assert.equal(response.status, 201);
  const data = await response.json();
  assert.match(data.token, /^ma_desktop_[0-9a-f-]{36}\.[0-9a-f]{64}$/);
  const claim = statements.find(x => x.sql.includes("UPDATE desktop_bridge_pairing_state"));
  assert.ok(claim);
  assert.match(claim.sql, /expires_at > \\?/);
});


test("paired device can upload a bounded JPEG observation and admin can retrieve it", async () => {
  const { env, statements } = fakeEnv();
  const deviceToken = "ma_desktop_" + deviceId + "." + "a".repeat(64);
  const uploaded = await handleDesktopBridge(new Request("https://ma.test/api/desktop-bridge/agent/observation", {
    method: "POST", headers: { authorization: "Bearer " + deviceToken, "content-type": "application/json" },
    body: JSON.stringify({ commandId, mimeType: "image/jpeg", data: "YWJj", metadata: { width: 800, height: 600, observation_id: 7 } })
  }), env);
  assert.equal(uploaded.status, 201);
  const saved = await uploaded.json();
  assert.equal(saved.observation.byteLength, 3);
  assert.equal(saved.observation.mimeType, "image/jpeg");
  assert.ok(statements.some(x => x.sql.includes("INSERT INTO desktop_bridge_observations")));
  const latest = await handleDesktopBridge(new Request("https://ma.test/api/desktop-bridge/observations/latest?deviceId=" + deviceId, { headers: adminHeaders }), env);
  assert.equal(latest.status, 200);
  const payload = await latest.json();
  assert.equal(payload.observation.data, "YWJj");
  assert.equal(payload.observation.metadata.width, 800);
});

test("visual observation upload rejects unsupported image types and oversized data", async () => {
  const { env } = fakeEnv();
  const deviceToken = "ma_desktop_" + deviceId + "." + "a".repeat(64);
  const headers = { authorization: "Bearer " + deviceToken, "content-type": "application/json" };
  const wrongType = await handleDesktopBridge(new Request("https://ma.test/api/desktop-bridge/agent/observation", { method: "POST", headers, body: JSON.stringify({ commandId, mimeType: "image/png", data: "YWJj" }) }), env);
  assert.equal(wrongType.status, 400);
  const tooLarge = await handleDesktopBridge(new Request("https://ma.test/api/desktop-bridge/agent/observation", { method: "POST", headers, body: JSON.stringify({ commandId, mimeType: "image/jpeg", data: "A".repeat(382964) }) }), env);
  assert.equal(tooLarge.status, 413);
});

test("one-time bootstrap pairing code is hashed, consumed once and never echoed", async () => {
  const statements = [];
  const DB = {
    prepare(sql) {
      return { bind(...params) {
        statements.push({ sql, params });
        return { async first() {
          if (sql.includes("UPDATE desktop_bridge_pairing_codes")) return { id: "pair-code-1" };
          return null;
        }, async run() { return { meta: { changes: 1 } }; }, async all() { return { results: [] }; } };
      }};
    }
  };
  const code = "ma_pair_" + "a".repeat(32);
  const env = { DB };
  const response = await handleDesktopBridge(new Request("https://ma.test/api/desktop-bridge/pair", {
    method: "POST", headers: { authorization: "Bearer " + code, "content-type": "application/json" },
    body: JSON.stringify({ name: "bootstrap-pc" })
  }), env);
  assert.equal(response.status, 201);
  const data = await response.json();
  assert.match(data.token, /^ma_desktop_[0-9a-f-]{36}\.[0-9a-f]{64}$/);
  assert.equal(JSON.stringify(data).includes(code), false);
  const claim = statements.find(x => x.sql.includes("UPDATE desktop_bridge_pairing_codes"));
  assert.ok(claim);
  assert.notEqual(claim.params[1], code);
});


test("semantic UI Automation commands are allowlisted with bounded arguments", async () => {
  const cases = [
    ["windows_list_windows", {}],
    ["windows_snapshot", {}],
    ["windows_focus", { title: "Settings" }],
    ["windows_click", { ref: "w1e5" }],
    ["windows_type", { ref: "w1e6", text: "hello" }],
    ["windows_fill", { ref: "w1e6", value: "hello" }],
    ["windows_get_text", { ref: "w1e6" }]
  ];
  for (const [tool, args] of cases) {
    const { env } = fakeEnv();
    const response = await handleDesktopBridge(new Request("https://ma.test/api/desktop-bridge/commands", {
      method: "POST", headers: adminHeaders,
      body: JSON.stringify({ deviceId, tool, arguments: args })
    }), env);
    assert.equal(response.status, 201, tool);
  }
});

test("semantic UI Automation rejects unsafe or malformed argument shapes", async () => {
  const cases = [
    ["windows_click", { ref: "w1e5", doubleClick: true }],
    ["windows_click", { ref: "w1e5", button: "right" }],
    ["windows_type", { ref: "w1e6", text: "x", submit: true }],
    ["windows_type", { ref: "w1e6", text: "x".repeat(4001) }],
    ["windows_focus", { title: "Settings", handle: "123" }],
    ["windows_launch", { path: "cmd.exe" }],
    ["windows_close", { handle: "123" }]
  ];
  for (const [tool, args] of cases) {
    const { env } = fakeEnv();
    const response = await handleDesktopBridge(new Request("https://ma.test/api/desktop-bridge/commands", {
      method: "POST", headers: adminHeaders,
      body: JSON.stringify({ deviceId, tool, arguments: args })
    }), env);
    assert.equal(response.status, 400, tool);
  }
});
