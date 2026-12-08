import test from "node:test";
import assert from "node:assert/strict";
import { AgentRuntime, ToolRegistry, PolicyEngine } from "../src/index.js";
import { registerSkillAgentTools } from "../src/skill-agent.js";

function fixture(overrides = {}) {
  const calls = [];
  const item = {
    enabled: true,
    trustedAt: "2026-12-08T00:00:00.000Z",
    digest: "a".repeat(64),
    manifest: { id: "hello-skill", version: "1.0.0", entry: "index.js" },
    ...overrides
  };
  const registry = {
    async list() { return [{ id: "hello-skill", enabled: item.enabled }]; },
    async get(id) { return id === "hello-skill" ? item : null; },
    async verify() { return { valid: true, expected: item.digest, actual: item.digest }; },
    async evaluate() { return { verdict: "no-known-indicators", findings: [] }; },
    async getProvenance() { return { status: "recorded", provenanceMatchesCurrent: true, trust: { trustMatchesCurrent: true } }; }
  };
  const tools = new ToolRegistry();
  registerSkillAgentTools({
    tools,
    registry,
    executors: {
      "hello-skill": async (input, context) => {
        calls.push({ input, context });
        return { greeting: input.name ?? "world" };
      }
    }
  });
  return { calls, item, registry, tools };
}

test("registers list, inspect and invoke tools without loading Skill package code", async () => {
  const { tools } = fixture();
  assert.deepEqual(tools.list().map(tool => tool.name), [
    "ma.skills.list", "ma.skills.inspect", "ma.skills.invoke"
  ]);
  assert.equal((await tools.get("ma.skills.list").execute())[0].id, "hello-skill");
  const inspected = await tools.get("ma.skills.inspect").execute({ skillId: "hello-skill" });
  assert.equal(inspected.integrity.valid, true);
  assert.equal(inspected.evaluation.verdict, "no-known-indicators");
  assert.equal(inspected.provenance.status, "recorded");
});

test("invokes only through the explicitly injected host executor", async () => {
  const { calls, tools } = fixture();
  const result = await tools.get("ma.skills.invoke").execute(
    { skillId: "hello-skill", input: { name: "MA" } },
    { taskId: "task-1" }
  );
  assert.deepEqual(result.output, { greeting: "MA" });
  assert.equal(result.provenanceStatus, "recorded");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].context.taskId, "task-1");
  assert.equal(calls[0].context.digest, "a".repeat(64));
});

test("refuses disabled or untrusted Skills", async () => {
  const { tools } = fixture({ enabled: false });
  await assert.rejects(
    tools.get("ma.skills.invoke").execute({ skillId: "hello-skill" }),
    /not explicitly trusted and enabled/
  );
});

test("refuses tampered Skills before invoking executor", async () => {
  const { calls, registry, tools } = fixture();
  registry.verify = async () => ({ valid: false, expected: "a".repeat(64), actual: "b".repeat(64) });
  await assert.rejects(
    tools.get("ma.skills.invoke").execute({ skillId: "hello-skill" }),
    /integrity verification failed/
  );
  assert.equal(calls.length, 0);
});

test("refuses critical static findings before invoking executor", async () => {
  const { calls, registry, tools } = fixture();
  registry.evaluate = async () => ({ verdict: "blocked", findings: [{ ruleId: "MASEC001" }] });
  await assert.rejects(
    tools.get("ma.skills.invoke").execute({ skillId: "hello-skill" }),
    /Static evaluation blocked/
  );
  assert.equal(calls.length, 0);
});

test("requires an executor explicitly supplied by the host", async () => {
  const tools = new ToolRegistry();
  const { registry } = fixture();
  registerSkillAgentTools({ tools, registry });
  await assert.rejects(
    tools.get("ma.skills.invoke").execute({ skillId: "hello-skill" }),
    /No trusted host executor/
  );
});

test("AgentRuntime policy pauses Skill invocation until matching approval", async () => {
  const { tools, calls } = fixture();
  const runtime = new AgentRuntime({
    tools,
    policy: new PolicyEngine({ mode: "confirm" })
  });
  const pending = await runtime.run({
    taskId: "approval-task",
    steps: [{ tool: "ma.skills.invoke", input: { skillId: "hello-skill", input: { name: "MA" } } }]
  });
  assert.equal(pending.status, "awaiting_approval");
  assert.equal(calls.length, 0);

  const completed = await runtime.resume("approval-task", {
    taskId: "approval-task",
    toolName: "ma.skills.invoke",
    approved: true
  });
  assert.equal(completed.status, "completed");
  assert.equal(calls.length, 1);
  assert.equal(completed.results.length, 1);
});

test("rejects malformed Skill identifiers and non-object inputs", async () => {
  const { tools } = fixture();
  await assert.rejects(
    tools.get("ma.skills.invoke").execute({ skillId: "../hello-skill" }),
    /valid skillId/
  );
  await assert.rejects(
    tools.get("ma.skills.invoke").execute({ skillId: "hello-skill", input: "shell command" }),
    /plain object/
  );
});

test("refuses invocation when recorded provenance no longer matches installed bytes", async () => {
  const { calls, registry, tools } = fixture();
  registry.getProvenance = async () => ({
    status: "recorded",
    provenanceMatchesCurrent: false,
    trust: { trustMatchesCurrent: true }
  });
  await assert.rejects(
    tools.get("ma.skills.invoke").execute({ skillId: "hello-skill" }),
    /provenance or trust receipt does not match current installed bytes/
  );
  assert.equal(calls.length, 0);
});


test("refuses locally enabled state without a matching digest-bound trust receipt", async () => {
  const { calls, registry, tools } = fixture();
  registry.getProvenance = async () => ({
    status: "recorded",
    provenanceMatchesCurrent: true,
    trust: { trustMatchesCurrent: false }
  });
  await assert.rejects(
    tools.get("ma.skills.invoke").execute({ skillId: "hello-skill" }),
    /provenance or trust receipt does not match current installed bytes/
  );
  assert.equal(calls.length, 0);
});


test("registers optional read-only catalog discovery and update tools", async () => {
  const calls = [];
  const { registry } = fixture();
  const catalog = {
    schemaVersion: 1,
    sourceUrl: "https://raw.githubusercontent.com/example/catalog/main/index.json",
    fetchedAt: "2026-12-08T00:00:00.000Z",
    entries: [{ id: "hello-skill", version: "2.0.0", publisher: { valid: true } }]
  };
  const tools = new ToolRegistry();
  registerSkillAgentTools({
    tools,
    registry,
    catalogProvider: {
      async load() { calls.push("load"); return catalog; },
      findUpdates(received, installed) {
        assert.equal(received, catalog);
        assert.ok(Array.isArray(installed));
        return [{ id: "hello-skill", currentVersion: "1.0.0", availableVersion: "2.0.0" }];
      }
    }
  });
  const listed = await tools.get("ma.skills.catalog.list").execute();
  assert.equal(listed.count, 1);
  assert.equal(listed.entries[0].version, "2.0.0");
  const updates = await tools.get("ma.skills.catalog.updates").execute();
  assert.equal(updates.count, 1);
  assert.equal(updates.updates[0].availableVersion, "2.0.0");
  assert.equal(calls.length, 2);
});

test("does not register catalog tools without an explicit provider", () => {
  const { tools } = fixture();
  const names = tools.list().map(tool => tool.name);
  assert.equal(names.includes("ma.skills.catalog.list"), false);
  assert.equal(names.includes("ma.skills.catalog.updates"), false);
});

test("rejects an invalid catalog provider before registering catalog tools", () => {
  const { registry } = fixture();
  const tools = new ToolRegistry();
  assert.throws(
    () => registerSkillAgentTools({ tools, registry, catalogProvider: {} }),
    /catalogProvider must provide load/
  );
});
