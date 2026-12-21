import test from "node:test";
import assert from "node:assert/strict";
import { handleDesktopBridge } from "./desktop-bridge.js";

const adminHeaders = { authorization: "Bearer test-admin-secret", "content-type": "application/json" };
const deviceId = "123e4567-e89b-42d3-a456-426614174000";
const commandId = "123e4567-e89b-42d3-a456-426614174001";

function fakeEnv() {
  const statements = [];
  const DB = {
    prepare(sql) {
      return {
        bind(...params) {
          statements.push({ sql, params });
          return {
            async first() {
              if (sql.includes("SELECT id, status FROM desktop_bridge_devices WHERE token_hash")) return { id: deviceId, status: "active" };
              if (sql.includes("SELECT id FROM desktop_bridge_devices WHERE id")) return { id: deviceId };
              if (sql.includes("SELECT id, tool_name, arguments_json FROM desktop_bridge_commands")) {
                return { id: commandId, tool_name: "desktop_observe", arguments_json: "{}" };
              }
              return null;
            },
            async all() { return { results: [] }; },
            async run() { return { meta: { changes: 1 } }; }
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
  assert.match(data.token, /^ma_desktop_[0-9a-f-]{36}\\.[0-9a-f]{64}$/);
  const claim = statements.find(x => x.sql.includes("UPDATE desktop_bridge_pairing_state"));
  assert.ok(claim);
  assert.match(claim.sql, /expires_at > \\?/);
});
