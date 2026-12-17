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
    get: async id => ({ skillId: id, status: "quarantined", revision: 1 }),
    clearAfterReview: async (id, options) => ({ skillId: id, status: "active", revision: options.expectedRevision + 1 }),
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


test("one Worker cannot authorize while another Worker revokes during Registry loading", async () => {
  let status = "active";
  let releaseLoad;
  const loadGate = new Promise(resolve => { releaseLoad = resolve; });
  const securityStore = {
    isBlocked: async () => status !== "active",
    revoke: async id => { status = "revoked"; return { skillId: id, status }; },
    quarantine: async id => { status = "quarantined"; return { skillId: id, status }; }
  };
  const registry = {
    loadEnabled: async () => {
      await loadGate;
      return { id: "ma.demo", digest, enabled: true, trusted: true, capabilities: ["research.read"] };
    },
    disable: async () => {}
  };
  const workerPolicy = { authorize: () => true };
  const monitor = { assertActive: async () => {}, recordViolation: async () => {} };
  const firstWorker = new SkillLifecycleController({ registry, securityStore, workerPolicy, monitor });
  const secondWorker = new SkillLifecycleController({ registry, securityStore, workerPolicy, monitor });
  const pendingAuthorization = firstWorker.authorize({
    skillId: "ma.demo", workerRole: "research", toolName: "search"
  });
  await Promise.resolve();
  await secondWorker.revoke("ma.demo", "Concurrent revoke from another Worker");
  releaseLoad();
  assert.equal(await pendingAuthorization, false);
});

test("security store read failure denies authorization even when monitor is unavailable", async () => {
  const { controller } = fixture({
    securityStore: { isBlocked: async () => { throw new Error("D1 unavailable"); } },
    monitor: { recordViolation: async () => { throw new Error("monitor unavailable"); } }
  });
  assert.equal(await controller.authorize({ skillId: "ma.demo", workerRole: "research", toolName: "search" }), false);
});

test("revocation remains authoritative when Registry disable fails", async () => {
  const blocked = new Set();
  const order = [];
  const { controller } = fixture({
    securityStore: {
      isBlocked: async id => blocked.has(id),
      revoke: async id => { order.push("persist"); blocked.add(id); return { skillId: id, status: "revoked" }; }
    },
    registry: { disable: async () => { order.push("disable"); throw new Error("Registry offline"); } }
  });
  const result = await controller.revoke("ma.demo");
  assert.deepEqual(order, ["persist", "disable"]);
  assert.equal(result.registryDisabled, false);
  assert.equal(await controller.authorize({ skillId: "ma.demo", workerRole: "research", toolName: "search" }), false);
});

test("restore refuses a changed digest even after human review", async () => {
  const { controller } = fixture({
    registry: { verify: async () => ({ valid: false, actual: "f".repeat(64) }) }
  });
  await assert.rejects(
    controller.restoreAfterReview("ma.demo", { reviewed: true }),
    /integrity verification failed/
  );
});


test("authorization denies non-boolean security-store responses and non-boolean policy grants", async () => {
  const { controller: unknownState } = fixture({
    securityStore: { isBlocked: async () => undefined }
  });
  assert.equal(await unknownState.authorize({ skillId: "ma.demo", workerRole: "research", toolName: "search" }), false);

  const { controller: malformedGrant } = fixture({
    workerPolicy: { authorize: () => "allow" }
  });
  assert.equal(await malformedGrant.authorize({ skillId: "ma.demo", workerRole: "research", toolName: "search" }), false);
});

test("enable refuses an unavailable or malformed security-state response", async () => {
  const { controller } = fixture({
    securityStore: { isBlocked: async () => undefined }
  });
  await assert.rejects(
    controller.enable("ma.demo", { trust: true, expectedDigest: digest }),
    /security state is unavailable/
  );
});


test("restore cannot clear a newer revoke that races with human review", async () => {
  let revision = 4;
  let releaseVerify;
  const verifyGate = new Promise(resolve => { releaseVerify = resolve; });
  const { controller } = fixture({
    securityStore: {
      get: async id => ({ skillId: id, status: "quarantined", revision }),
      revoke: async id => { revision += 1; return { skillId: id, status: "revoked", revision }; },
      clearAfterReview: async (id, { expectedRevision }) => {
        if (revision !== expectedRevision) throw new Error("Security state changed during review");
        revision += 1;
        return { skillId: id, status: "active", revision };
      }
    },
    registry: { verify: async () => { await verifyGate; return { valid: true, actual: digest }; } }
  });
  const restoring = controller.restoreAfterReview("ma.demo", { reviewed: true });
  await Promise.resolve();
  await controller.revoke("ma.demo", "Concurrent security incident");
  releaseVerify();
  await assert.rejects(restoring, /Security state changed during review/);
  assert.equal(revision, 5);
});

test("restore requires a versioned blocked state before beginning review", async () => {
  const { controller } = fixture({
    securityStore: { get: async id => ({ skillId: id, status: "active", revision: 2 }) }
  });
  await assert.rejects(
    controller.restoreAfterReview("ma.demo", { reviewed: true }),
    /not in a valid blocked state/
  );
});


test("last-moment execution check reads durable deny state without reloading the Skill", async () => {
  let loads = 0;
  let blocked = false;
  const { controller } = fixture({
    registry: { loadEnabled: async () => { loads += 1; throw new Error("must not reload"); } },
    securityStore: { isBlocked: async () => blocked }
  });
  assert.equal(await controller.assertExecutionAllowed({ skillId: "ma.demo" }), true);
  blocked = true;
  assert.equal(await controller.assertExecutionAllowed({ skillId: "ma.demo" }), false);
  assert.equal(loads, 0);
});

test("last-moment execution check fails closed when durable security state is unavailable", async () => {
  const { controller } = fixture({
    securityStore: { isBlocked: async () => { throw new Error("D1 unavailable"); } }
  });
  assert.equal(await controller.assertExecutionAllowed({ skillId: "ma.demo" }), false);
});
