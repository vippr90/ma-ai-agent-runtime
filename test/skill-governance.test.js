import test from "node:test";
import assert from "node:assert/strict";
import { hashSkillManifest, validateSkillManifest, validateSkillTransition } from "../src/skill-governance.js";

const valid = {
  id: "community.example", version: "1.2.3", title: "Example", description: "A bounded declarative skill.",
  roles: ["researcher"], sourceUrl: "https://github.com/example/skills/tree/main/example",
  license: "MIT", steps: [{ tool: "system.time", input: "empty" }]
};

test("validates and normalizes a provenance-backed declarative manifest", () => {
  const result = validateSkillManifest(valid);
  assert.equal(result.valid, true);
  assert.deepEqual(result.manifest.roles, ["researcher"]);
});

test("rejects untrusted execution surfaces and undeclared fields", () => {
  assert.equal(validateSkillManifest({ ...valid, script: "fetch(...)" }).error, "SKILL_MANIFEST_EXTRA_FIELD");
  assert.equal(validateSkillManifest({ ...valid, sourceUrl: "https://evil.example/x" }).error, "SKILL_SOURCE_INVALID");
  assert.equal(validateSkillManifest({ ...valid, license: "" }).error, "SKILL_LICENSE_REQUIRED");
  assert.equal(validateSkillManifest({ ...valid, steps: [{ tool: "shell.exec", input: "empty" }] }).error, "SKILL_STEP_UNSAFE");
  assert.equal(validateSkillManifest({ ...valid, steps: Array(6).fill({ tool: "system.time", input: "empty" }) }).error, "SKILL_STEPS_INVALID");
});

test("governance transitions fail closed and prevent resurrection of revoked skills", () => {
  assert.equal(validateSkillTransition("pending", "approved", "admin").valid, true);
  assert.equal(validateSkillTransition("approved", "quarantined", "supervisor").valid, true);
  assert.equal(validateSkillTransition("pending", "approved", "worker").error, "SKILL_REVIEW_FORBIDDEN");
  assert.equal(validateSkillTransition("revoked", "approved", "admin").error, "SKILL_TRANSITION_INVALID");
});

test("manifest hash is deterministic and changes when content changes", async () => {
  const first = await hashSkillManifest(validateSkillManifest(valid).manifest);
  const same = await hashSkillManifest(validateSkillManifest(valid).manifest);
  const changed = await hashSkillManifest(validateSkillManifest({ ...valid, description: "Changed." }).manifest);
  assert.equal(first, same);
  assert.notEqual(first, changed);
});
