import test from "node:test";
import assert from "node:assert/strict";
import worker from "../workers/ma-cloud-workspace/index.js";

class Bucket {
  objects = new Map();
  async get(key) {
    const bytes = this.objects.get(key);
    return bytes ? { arrayBuffer: async () => bytes.slice().buffer } : null;
  }
  async put(key, value) { this.objects.set(key, new Uint8Array(value)); }
  async list({ prefix }) {
    return { objects: [...this.objects.keys()].filter(key => key.startsWith(prefix)).sort().map(key => ({ key })), truncated: false };
  }
  async delete(keys) { for (const key of Array.isArray(keys) ? keys : [keys]) this.objects.delete(key); }
}
function envFor(bucket, enabled = true) {
  return {
    DB: { prepare() { return { bind() { return this; }, async run() { return { success: true }; } }; } },
    MA_ADMIN_TOKEN: "test-admin-token",
    MA_SKILL_REGISTRY_ENABLED: enabled ? "true" : "false",
    SKILLS: bucket
  };
}
const manifest = {
  schemaVersion: 1, id: "ma.api.demo", name: "API Demo", version: "1.0.0",
  description: "Worker API test", author: "MA", license: "MIT", entry: "SKILL.md",
  runtime: { name: "ma-ai", version: "*" }, capabilities: [], permissions: [], tags: []
};
const auth = { authorization: "Bearer test-admin-token", "content-type": "application/json" };

test("cloud Skill Registry API is disabled unless explicitly enabled", async () => {
  const response = await worker.fetch(new Request("https://ma.test/api/skills", { headers: auth }), envFor(new Bucket(), false));
  assert.equal(response.status, 503);
});

test("Worker installs, lists, enables and disables a cloud Skill through R2 binding", async () => {
  const bucket = new Bucket(), env = envFor(bucket);
  const installedResponse = await worker.fetch(new Request("https://ma.test/api/skills", {
    method: "POST", headers: auth,
    body: JSON.stringify({ manifest, files: { "SKILL.md": "# API Skill\n" } })
  }), env);
  const installedBody = await installedResponse.json();
  assert.equal(installedResponse.status, 201);
  assert.equal(installedBody.skill.enabled, false);
  const digest = installedBody.skill.digest;

  const listResponse = await worker.fetch(new Request("https://ma.test/api/skills", { headers: auth }), env);
  assert.equal((await listResponse.json()).skills.length, 1);

  const enabledResponse = await worker.fetch(new Request("https://ma.test/api/skills/ma.api.demo/enable", {
    method: "POST", headers: auth,
    body: JSON.stringify({ trust: true, expectedDigest: digest })
  }), env);
  assert.equal(enabledResponse.status, 200);
  assert.equal((await enabledResponse.json()).skill.enabled, true);

  const disabledResponse = await worker.fetch(new Request("https://ma.test/api/skills/ma.api.demo/disable", {
    method: "POST", headers: auth
  }), env);
  assert.equal(disabledResponse.status, 200);
  assert.equal((await disabledResponse.json()).skill.enabled, false);
});
