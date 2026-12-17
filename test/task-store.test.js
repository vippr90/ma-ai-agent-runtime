import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentRuntime, ToolRegistry, PolicyEngine, JsonFileTaskStore } from "../src/index.js";

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), "ma-task-store-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return new JsonFileTaskStore(directory);
}

function tools(counter = { value: 0 }) {
  const registry = new ToolRegistry();
  registry.register({ name: "increment", execute: () => ++counter.value });
  return registry;
}

test("JSON task store persists and reloads task state", async (t) => {
  const store = await fixture(t);
  const state = { taskId: "task/one", steps: [], index: 0, results: [], audit: [], status: "awaiting_approval", executionState: "idle", currentStep: null };
  await store.save(state);
  assert.deepEqual(await store.load("task/one"), state);
  assert.deepEqual(await store.list(), [state]);
});

test("pending approval survives runtime reconstruction", async (t) => {
  const store = await fixture(t);
  const counter = { value: 0 };
  const first = new AgentRuntime({ tools: tools(counter), policy: new PolicyEngine({ mode: "confirm" }), store });
  const pending = await first.run({ taskId: "persisted-pause", steps: [{ tool: "increment" }] });
  assert.equal(pending.status, "awaiting_approval");
  assert.equal(counter.value, 0);

  const restarted = new AgentRuntime({ tools: tools(counter), policy: new PolicyEngine({ mode: "confirm" }), store });
  const completed = await restarted.resume("persisted-pause", { taskId: "persisted-pause", toolName: "increment", approved: true });
  assert.equal(completed.status, "completed");
  assert.equal(counter.value, 1);
});

test("uncertain in-flight tool is never replayed automatically after restart", async (t) => {
  const store = await fixture(t);
  const counter = { value: 0 };
  await store.save({
    taskId: "crash-window",
    steps: [{ tool: "increment" }],
    index: 0,
    results: [],
    audit: [],
    status: "running",
    executionState: "executing",
    currentStep: 0
  });
  const restarted = new AgentRuntime({ tools: tools(counter), policy: new PolicyEngine({ mode: "open" }), store });
  const result = await restarted.resume("crash-window");
  assert.equal(result.status, "interrupted");
  assert.equal(result.recovery, "manual_reconciliation_required");
  assert.equal(counter.value, 0);
  assert.equal((await store.load("crash-window")).status, "interrupted");
});

test("duplicate task IDs are rejected when a durable record exists", async (t) => {
  const store = await fixture(t);
  const runtime = new AgentRuntime({ tools: tools(), policy: new PolicyEngine({ mode: "open" }), store });
  await runtime.run({ taskId: "once-only", steps: [] });
  await assert.rejects(
    () => runtime.run({ taskId: "once-only", steps: [] }),
    /already exists in persistent storage/
  );
});

test("corrupted records fail closed on checksum mismatch", async (t) => {
  const store = await fixture(t);
  await store.save({ taskId: "integrity", steps: [], index: 0, results: [], audit: [] });
  const { readFile, writeFile } = await import("node:fs/promises");
  const { readdir } = await import("node:fs/promises");
  const name = (await readdir(store.directory)).find((entry) => entry.endsWith(".json"));
  const path = join(store.directory, name);
  const envelope = JSON.parse(await readFile(path, "utf8"));
  envelope.payload += " ";
  await writeFile(path, JSON.stringify(envelope));
  await assert.rejects(() => store.load("integrity"), /checksum mismatch/);
});
