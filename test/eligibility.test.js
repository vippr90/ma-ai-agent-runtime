import test from "node:test";
import assert from "node:assert/strict";
import { evaluateCapability, partitionCapabilities } from "../cloud/worker/src/eligibility.js";

const base = {
  id: "cloud-tool-01",
  name: "Free cloud tool",
  license: "MIT",
  license_verified: true,
  cost_model: "free",
  monthly_cost_usd: 0,
  requires_payment_card: false,
  automatic_paid_overage: false,
  requires_pc: false,
  requires_self_hosted_runner: false,
  requires_account: false,
  cloud_compatible: true,
  evidence_verified: true,
  source_url: "https://example.org/pricing",
};

test("verified free cloud tool enters the queue", () => {
  const result = evaluateCapability(base);
  assert.equal(result.decision, "eligible");
  assert.equal(result.queue, true);
  assert.deepEqual(result.reasons, []);
});

test("paid, card-required, PC-dependent and non-cloud tools are blocked", () => {
  for (const candidate of [
    { ...base, cost_model: "paid" },
    { ...base, requires_payment_card: true },
    { ...base, requires_pc: true },
    { ...base, cloud_compatible: false },
    { ...base, automatic_paid_overage: true },
    { ...base, monthly_cost_usd: 0.01 },
  ]) {
    assert.equal(evaluateCapability(candidate).decision, "blocked");
    assert.equal(evaluateCapability(candidate).queue, false);
  }
});

test("unknown license, cost, account, evidence, or cloud compatibility is held outside the queue", () => {
  for (const candidate of [
    { ...base, license: "NOASSERTION" },
    { ...base, license_verified: false },
    { ...base, cost_model: "unknown" },
    { ...base, monthly_cost_usd: undefined },
    { ...base, cloud_compatible: undefined },
    { ...base, evidence_verified: false },
    { ...base, requires_account: true, account_ready: false },
    { ...base, cost_model: "free_tier", overages_disabled: false },
  ]) {
    assert.equal(evaluateCapability(candidate).decision, "held");
    assert.equal(evaluateCapability(candidate).queue, false);
  }
});

test("missing connected service or permission holds the candidate outside the queue", () => {
  const result = evaluateCapability({
    ...base,
    required_services: ["github", "pcloud"],
    required_permissions: ["repository:write"],
  }, {
    connectedServices: ["github"],
    availablePermissions: [],
  });
  assert.equal(result.decision, "held");
  assert.ok(result.reasons.includes("service_not_connected:pcloud"));
  assert.ok(result.reasons.includes("permission_unavailable:repository:write"));
});

test("free-tier candidate enters only when overages are disabled", () => {
  assert.equal(evaluateCapability({ ...base, cost_model: "free_tier", overages_disabled: true }).decision, "eligible");
});

test("partition sends only eligible capabilities to queue and removes the rest", () => {
  const result = partitionCapabilities([
    base,
    { ...base, id: "paid-tool-02", cost_model: "paid" },
    { ...base, id: "unknown-tool-03", cost_model: "unknown" },
  ]);
  assert.deepEqual(result.queue.map((item) => item.id), ["cloud-tool-01"]);
  assert.deepEqual(result.dropped.map((item) => item.id), ["paid-tool-02"]);
  assert.deepEqual(result.held.map((item) => item.id), ["unknown-tool-03"]);
});

test("invalid candidates fail closed", () => {
  assert.throws(() => evaluateCapability({ ...base, id: "x" }), /stable/);
  assert.throws(() => evaluateCapability({ ...base, name: "" }), /name/);
});
