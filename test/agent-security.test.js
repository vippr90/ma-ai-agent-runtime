import test from "node:test";
import assert from "node:assert/strict";
import { AGENT_ROLE_SCOPES, CREDENTIAL_SCOPES, resolveAgentScopes } from "../src/agent-security.js";

test("effective permissions are bounded by each role ceiling", () => {
  const excessive = [...CREDENTIAL_SCOPES, "admin:*", "credentials:write"];
  for (const [role, expected] of Object.entries(AGENT_ROLE_SCOPES)) {
    assert.deepEqual(resolveAgentScopes(role, excessive), [...expected]);
  }
});

test("valid narrower grants remain narrower than the role ceiling", () => {
  assert.deepEqual(resolveAgentScopes("researcher", ["ai:consult", "memory:read"]), ["ai:consult", "memory:read"]);
  assert.deepEqual(resolveAgentScopes("worker", ["memory:read", "ai:consult"]), ["ai:consult"]);
});

test("malformed persisted grants and unknown roles fail closed", () => {
  assert.deepEqual(resolveAgentScopes("worker", null), []);
  assert.deepEqual(resolveAgentScopes("worker", "ai:consult"), []);
  assert.deepEqual(resolveAgentScopes("unknown", ["ai:consult"]), []);
  assert.deepEqual(resolveAgentScopes("analyst", [null, 4, "admin:*"]), []);
});

test("duplicate and unknown grants never expand permissions", () => {
  assert.deepEqual(resolveAgentScopes("worker", ["ai:consult", "ai:consult", "admin:*"]), ["ai:consult"]);
});

test("only supervisor role can receive delegated task bridge scopes", () => {
  assert.deepEqual(resolveAgentScopes("supervisor", ["tasks:dispatch", "tasks:read"]), ["tasks:dispatch", "tasks:read"]);
  assert.deepEqual(resolveAgentScopes("researcher", ["tasks:dispatch", "tasks:read"]), []);
  assert.deepEqual(resolveAgentScopes("analyst", ["tasks:dispatch", "tasks:read"]), []);
  assert.deepEqual(resolveAgentScopes("worker", ["tasks:dispatch", "tasks:read"]), []);
});
