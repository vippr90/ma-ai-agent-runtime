import test from "node:test";
import assert from "node:assert/strict";
import { SkillLifecycleController } from "../src/skill-lifecycle-controller.js";

const digest = "a".repeat(64);
function fixture(overrides = {}) {
  const calls = [];
  const registry = {
    verify: async () => ({ valid: true, actual: digest }),
    evaluate: async () => ({ verdict: "no-known-indicators" }),
    loadEnabled: async () => ({
      id: "ma.demo", digest, enabled: true, trusted: true,
      capabilities: ["research.read"]
    }),
    enable: async (_id, options) => ({ enabled: true, options }),
    disable: async id => { calls.push(["disable", id]); },
    ...overrides.registry
  };
  const securityStore = {
    isBlocked: async () => false,
    quarantine: async id => ({ skillId: id, status: "quarantined" }),
    revoke: async id => ({ skillId: id, status: "revoked" }),
    clearAfterReview: async id => ({ skillId: id, status: "active" }),
    ...overrides.securityStore
  };
  const monitor = {
    assertActive: async () => {},
    recordViolation: async event => { calls.push(["violation", event]); },
    ...overrides.monitor
  };
  const workerPolicy = {
    authorize: () => true,
    ...overrides.workerPolicy
  };
  return {
    calls,
    controller: new SkillLifecycleController({ registry, securityStore, workerPolicy, monitor })
  };
}

test("authorization checks the durable block state before loading a Skill", async () => {
  let loaded = false;
  const { controller } = fixture({
    registry: { loadEnabled: async () => { loaded = true; throw new Error("must not load"); } },
    securityStore: { isBlocked: async () => true }
  });
  assert.equal(await controller.authorize({ skillId: "ma.demo", workerRole: "research", toolName: "search" }), false);
  assert.equal(loaded, false);
});

test("authorization delegates exact capability decision to Worker policy", async () => {
  const { controller } = fixture({ workerPolicy: { authorize: input => input.skill.capabilities.includes("research.read") } });
  assert.equal(await controller.authorize({ skillId: "ma.demo", workerRole: "research", toolName: "search" }), true);
});

test("integrity failure records a critical violation and denies authorization", async () => {
  const { controller, calls } = fixture({
    registry: { loadEnabled: async () => { throw new Error("Skill integrity verification failed"); } }
  });
  assert.equal(await controller.authorize({ skillId: "ma.demo", workerRole: "research", toolName: "search" }), false);
  assert.equal(calls[0][1].severity, "critical");
});

test("enable requires explicit trust and a matching reviewed digest", async () => {
  const { controller } = fixture();
  await assert.rejects(controller.enable("ma.demo", { expectedDigest: digest }), /trust confirmation/);
  await assert.rejects(controller.enable("ma.demo", { trust: true, expectedDigest: "b".repeat(64) }), /integrity verification/);
  const result = await controller.enable("ma.demo", { trust: true, expectedDigest: digest });
  assert.equal(result.enabled, true);
});

test("quarantine persists deny state before attempting registry disable", async () => {
  const order = [];
  const { controller } = fixture({
    securityStore: { quarantine: async id => { order.push("persist"); return { skillId: id }; } },
    registry: { disable: async () => { order.push("disable"); throw new Error("offline"); } }
  });
  const result = await controller.quarantine("ma.demo");
  assert.deepEqual(order, ["persist", "disable"]);
  assert.equal(result.status, "quarantined");
  assert.equal(result.registryDisabled, false);
});

test("restore after review clears quarantine but never re-enables Skill", async () => {
  let enabled = false;
  const { controller } = fixture({
    registry: { enable: async () => { enabled = true; } }
  });
  await assert.rejects(controller.restoreAfterReview("ma.demo"), /human security review/);
  const result = await controller.restoreAfterReview("ma.demo", { reviewed: true });
  assert.equal(result.status, "restored-disabled");
  assert.equal(result.enabled, false);
  assert.equal(enabled, false);
});

test("blocked static evaluation prevents restore", async () => {
  const { controller } = fixture({ registry: { evaluate: async () => ({ verdict: "blocked" }) } });
  await assert.rejects(controller.restoreAfterReview("ma.demo", { reviewed: true }), /blocks restoration/);
});
