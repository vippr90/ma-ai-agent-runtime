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
test("storage failure after a successful side effect remains an uncertain execution", async () => {
  const persisted = new Map();
  let writes = 0;
  const store = {
    async load(id) { return persisted.has(id) ? structuredClone(persisted.get(id)) : null; },
    async save(state) {
      writes += 1;
      if (writes === 3) throw new Error("simulated disk failure after tool completion");
      persisted.set(state.taskId, structuredClone(state));
    },
    async remove(id) { persisted.delete(id); }
  };
  const counter = { value: 0 };
  const first = new AgentRuntime({ tools: tools(counter), policy: new PolicyEngine({ mode: "open" }), store });
  await assert.rejects(
    () => first.run({ taskId: "disk-failure-window", steps: [{ tool: "increment" }] }),
    /simulated disk failure/
  );
  assert.equal(counter.value, 1);

  const restarted = new AgentRuntime({ tools: tools(counter), policy: new PolicyEngine({ mode: "open" }), store });
  const recovered = await restarted.resume("disk-failure-window");
  assert.equal(recovered.status, "interrupted");
  assert.equal(counter.value, 1, "the completed side effect must not be replayed");
});


test("operator reconciliation records an already-applied side effect without replay", async (t) => {
  const store = await fixture(t);
  const counter = { value: 0 };
  const registry = new ToolRegistry();
  registry.register({ name: "commit-then-timeout", execute: () => { counter.value += 1; throw new Error("timeout after commit"); } });
  const runtime = new AgentRuntime({ tools: registry, policy: new PolicyEngine({ mode: "open" }), store });
  const interrupted = await runtime.run({ taskId: "reconcile-applied", steps: [{ tool: "commit-then-timeout" }] });
  assert.equal(interrupted.status, "interrupted");
  const completed = await runtime.reconcile("reconcile-applied", {
    outcome: "applied",
    evidence: "Verified remote record ID 8421 exists",
    output: { remoteId: "8421" }
  });
  assert.equal(completed.status, "completed");
  assert.equal(counter.value, 1, "an already-applied external effect must not be repeated");
  assert.deepEqual(completed.results[0].output, { remoteId: "8421" });
});

test("operator reconciliation retries only after asserting the side effect did not occur", async (t) => {
  const store = await fixture(t);
  const counter = { value: 0 };
  const registry = new ToolRegistry();
  registry.register({ name: "commit-once", execute: () => {
    counter.value += 1;
    if (counter.value === 1) throw new Error("connection lost before remote commit");
    return "committed";
  }});
  const runtime = new AgentRuntime({ tools: registry, policy: new PolicyEngine({ mode: "open" }), store });
  const interrupted = await runtime.run({ taskId: "reconcile-not-applied", steps: [{ tool: "commit-once" }] });
  assert.equal(interrupted.status, "interrupted");
  const completed = await runtime.reconcile("reconcile-not-applied", {
    outcome: "not_applied",
    evidence: "Checked remote ledger; no matching operation exists"
  });
  assert.equal(completed.status, "completed");
  assert.equal(counter.value, 2);
});

test("reconciliation rejects missing or weak evidence and non-interrupted tasks", async (t) => {
  const store = await fixture(t);
  const runtime = new AgentRuntime({ tools: tools(), policy: new PolicyEngine({ mode: "open" }), store });
  await runtime.run({ taskId: "not-interrupted", steps: [] });
  await assert.rejects(() => runtime.reconcile("not-interrupted", {
    outcome: "applied", evidence: "checked"
  }), /not awaiting interrupted-execution reconciliation/);
});

test("a rejected tool call is persisted as uncertain and is not replayed", async (t) => {
  const store = await fixture(t);
  const counter = { value: 0 };
  const registry = new ToolRegistry();
  registry.register({
    name: "side-effect-then-error",
    execute: () => {
      counter.value += 1;
      throw new Error("connection lost after remote commit");
    }
  });
  const first = new AgentRuntime({ tools: registry, policy: new PolicyEngine({ mode: "open" }), store });
  const result = await first.run({ taskId: "tool-error-window", steps: [{ tool: "side-effect-then-error" }] });
  assert.equal(result.status, "interrupted");
  assert.equal(result.recovery, "manual_reconciliation_required");
  assert.equal(counter.value, 1);

  const restarted = new AgentRuntime({ tools: registry, policy: new PolicyEngine({ mode: "open" }), store });
  const recovered = await restarted.resume("tool-error-window");
  assert.equal(recovered.status, "interrupted");
  assert.equal(counter.value, 1, "the uncertain external side effect must not be replayed");
});
