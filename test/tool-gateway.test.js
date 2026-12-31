import test from "node:test";
import assert from "node:assert/strict";
import { listToolsForRole, validateToolCall } from "../src/tool-gateway.js";

test("system.time is available to every active role", () => {
  for (const role of ["supervisor", "researcher", "analyst", "worker"]) {
    assert.equal(validateToolCall(role, "system.time", {}).valid, true);
  }
});

test("memory.search is restricted to read-capable roles", () => {
  assert.equal(validateToolCall("researcher", "memory.search", { query: "agent" }).valid, true);
  assert.equal(validateToolCall("worker", "memory.search", { query: "agent" }).error, "TOOL_FORBIDDEN");
});

test("unknown tools and roles fail closed", () => {
  assert.equal(validateToolCall("worker", "shell.exec", {}).error, "TOOL_NOT_FOUND");
  assert.equal(validateToolCall("root", "system.time", {}).error, "AGENT_ROLE_INVALID");
});

test("tool input rejects extra fields, wrong types and oversized queries", () => {
  assert.equal(validateToolCall("researcher", "system.time", { command: "whoami" }).error, "TOOL_INPUT_INVALID");
  assert.equal(validateToolCall("researcher", "memory.search", { query: 7 }).error, "TOOL_INPUT_INVALID");
  assert.equal(validateToolCall("researcher", "memory.search", { query: "x".repeat(121) }).error, "TOOL_INPUT_INVALID");
  assert.equal(validateToolCall("researcher", "memory.search", { query: "  ai  " }).input.query, "ai");
});

test("catalog exposes only tools allowed to the role", () => {
  assert.deepEqual(listToolsForRole("worker").map(item => item.name), ["system.time"]);
});


test("Worker gateway uses the shared schema validator and rejects nested unexpected payloads", () => {
  assert.equal(validateToolCall("researcher", "memory.search", { query: "agent", options: { includeSecrets: true } }).error, "TOOL_INPUT_INVALID");
  assert.equal(validateToolCall("researcher", "memory.search", { query: " " }).error, "TOOL_INPUT_INVALID");
  assert.equal(validateToolCall("worker", "system.time", { query: "agent" }).error, "TOOL_INPUT_INVALID");
});
