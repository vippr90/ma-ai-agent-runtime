import test from "node:test";
import assert from "node:assert/strict";
import { AgentRuntime, ToolRegistry, PolicyEngine, PolicyDeniedError, StepLimitError, SkillCapabilityPolicy, createSkillToolAuthorizer, WorkerCapabilityPolicy, SkillIsolationMonitor, createWorkerSkillAuthorizer } from "../src/index.js";

function makeTools(counter = { value: 0 }) {
  const tools = new ToolRegistry();
  tools.register({ name: "add", description: "Add two numbers", execute: ({ a, b }) => { counter.value++; return a + b; } });
  tools.register({ name: "danger", execute: () => "should not run" });
  return tools;
}
const verifyApproval = async (token, scope) =>
  token?.taskId === scope.taskId &&
  token?.step === scope.step &&
  token?.toolName === scope.toolName &&
  token?.inputDigest === scope.inputDigest;
const approvalFor = (pending) => ({
  taskId: pending.taskId,
  step: pending.pending.step,
  toolName: pending.pending.tool,
  inputDigest: pending.pending.inputDigest
});

test("open policy executes a registered tool and records an audit trail", async () => {
  const runtime = new AgentRuntime({ tools: makeTools(), policy: new PolicyEngine({ mode: "open" }) });
  const result = await runtime.run({ taskId: "t-1", steps: [{ tool: "add", input: { a: 2, b: 3 } }] });
  assert.equal(result.status, "completed");
  assert.equal(result.results[0].output, 5);
  assert.ok(result.audit.some(e => e.type === "tool.completed"));
});

test("confirm policy pauses and resumes with exact-scope verified approval", async () => {
  const counter = { value: 0 };
  const runtime = new AgentRuntime({ tools: makeTools(counter), policy: new PolicyEngine({ mode: "confirm" }), verifyApproval });
  const pending = await runtime.run({ taskId: "t-2", steps: [{ tool: "add", input: { a: 1, b: 1 } }] });
  assert.equal(pending.status, "awaiting_approval");
  assert.equal(counter.value, 0);
  const approved = await runtime.resume("t-2", approvalFor(pending));
  assert.equal(approved.status, "completed");
  assert.equal(counter.value, 1);
});

test("resume never replays completed earlier steps after a later approval gate", async () => {
  const counter = { value: 0 };
  const runtime = new AgentRuntime({ tools: makeTools(counter), policy: new PolicyEngine({ mode: "confirm" }), verifyApproval });
  const steps = [
    { tool: "add", input: { a: 1, b: 2 } },
    { tool: "add", input: { a: 3, b: 4 } }
  ];
  const firstPause = await runtime.run({ taskId: "t-resume", steps });
  assert.equal(firstPause.status, "awaiting_approval");
  const afterFirstApproval = await runtime.resume("t-resume", approvalFor(firstPause));
  assert.equal(afterFirstApproval.status, "awaiting_approval");
  assert.equal(counter.value, 1);
  const completed = await runtime.resume("t-resume", approvalFor(afterFirstApproval));
  assert.equal(completed.status, "completed");
  assert.equal(counter.value, 2);
  assert.deepEqual(completed.results.map(item => item.output), [3, 7]);
});

test("restricted policy denies tools outside the allowlist", async () => {
  const runtime = new AgentRuntime({ tools: makeTools(), policy: new PolicyEngine({ mode: "restricted", allow: ["add"] }) });
  await assert.rejects(() => runtime.run({ taskId: "t-3", steps: [{ tool: "danger" }] }), PolicyDeniedError);
});

test("step limit is enforced before execution", async () => {
  const runtime = new AgentRuntime({ tools: makeTools(), policy: new PolicyEngine({ mode: "open" }), maxSteps: 1 });
  await assert.rejects(() => runtime.run({ taskId: "t-4", steps: [{ tool: "add" }, { tool: "add" }] }), StepLimitError);
});

test("tool failures are captured as failed task results", async () => {
  const tools = new ToolRegistry();
  tools.register({ name: "explode", execute: () => { throw new Error("boom"); } });
  const runtime = new AgentRuntime({ tools, policy: new PolicyEngine({ mode: "open" }) });
  const result = await runtime.run({ taskId: "t-5", steps: [{ tool: "explode" }] });
  assert.equal(result.status, "failed");
  assert.equal(result.error.message, "boom");
});

test("duplicate tool names are rejected", () => {
  const tools = makeTools();
  assert.throws(() => tools.register({ name: "add", execute: () => 0 }), /already registered/);
});

test("the same task cannot execute concurrently under one task ID", async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let laterCalls = 0;
  const tools = new ToolRegistry()
    .register({ name: "slow", execute: async () => { await gate; return "done"; } })
    .register({ name: "later", execute: () => { laterCalls += 1; return "unexpected"; } });
  const runtime = new AgentRuntime({ tools, policy: new PolicyEngine({ mode: "open" }) });
  const first = runtime.run({
    taskId: "t-concurrent",
    steps: [{ tool: "slow" }, { tool: "later" }]
  });
  await assert.rejects(
    () => runtime.run({ taskId: "t-concurrent", steps: [{ tool: "slow" }] }),
    /already active/
  );
  assert.equal(runtime.cancel("t-concurrent"), true);
  release();
  const cancelled = await first;
  assert.equal(cancelled.status, "cancelled");
  assert.equal(cancelled.results.length, 1, "an uncooperative in-flight tool may finish, but no later step may start");
  assert.equal(laterCalls, 0);
});

test("an approval cannot be resumed or cancelled concurrently", async () => {
  let release;
  let enteredResolve;
  const gate = new Promise(resolve => { release = resolve; });
  const entered = new Promise(resolve => { enteredResolve = resolve; });
  const runtime = new AgentRuntime({
    tools: makeTools(),
    policy: new PolicyEngine({ mode: "confirm" }),
    verifyApproval: async () => { enteredResolve(); await gate; return true; }
  });
  const pending = await runtime.run({ taskId: "t-resume-race", steps: [{ tool: "add", input: { a: 4, b: 5 } }] });
  const firstResume = runtime.resume("t-resume-race", approvalFor(pending));
  await entered;
  await assert.rejects(
    () => runtime.resume("t-resume-race", approvalFor(pending)),
    /already active/
  );
  assert.equal(runtime.cancel("t-resume-race"), false);
  release();
  const completed = await firstResume;
  assert.equal(completed.status, "completed");
});

test("pending task can be cancelled and cannot later be resumed", async () => {
  const runtime = new AgentRuntime({ tools: makeTools(), policy: new PolicyEngine({ mode: "confirm" }) });
  await runtime.run({ taskId: "t-cancel", steps: [{ tool: "add" }] });
  assert.equal(runtime.cancel("t-cancel"), true);
  assert.equal(runtime.cancel("t-cancel"), false);
  await assert.rejects(() => runtime.resume("t-cancel", { taskId: "t-cancel", toolName: "add", approved: true }), /No task is awaiting approval/);
});

test("registry metadata is isolated from caller mutation", () => {
  const schema = { type: "object", properties: { input: { type: "string" } } };
  const tags = ["safe"];
  const tools = new ToolRegistry();
  tools.register({ name: "snapshot", inputSchema: schema, tags, execute: () => true });

  schema.properties.input.type = "number";
  tags.push("changed");
  const registered = tools.get("snapshot");
  assert.equal(registered.inputSchema.properties.input.type, "string");
  assert.deepEqual(registered.tags, ["safe"]);
  assert.throws(() => { registered.inputSchema.properties.input.type = "number"; }, TypeError);
  assert.throws(() => { registered.tags.push("changed"); }, TypeError);

  const listed = tools.list();
  listed[0].inputSchema.properties.input.type = "boolean";
  listed[0].tags.push("listed-change");
  assert.equal(tools.get("snapshot").inputSchema.properties.input.type, "string");
  assert.deepEqual(tools.get("snapshot").tags, ["safe"]);
});

test("approval resumes the original plan snapshot after caller mutation", async () => {
  const counter = { value: 0 };
  const runtime = new AgentRuntime({
    tools: makeTools(counter),
    policy: new PolicyEngine({ mode: "confirm" }),
    verifyApproval
  });
  const steps = [{ tool: "add", input: { a: 2, b: 3 } }];
  const pending = await runtime.run({ taskId: "t-plan-snapshot", steps });
  steps[0].tool = "danger";
  steps[0].input.a = 1000;

  const completed = await runtime.resume("t-plan-snapshot", approvalFor(pending));
  assert.equal(completed.status, "completed");
  assert.equal(completed.results[0].tool, "add");
  assert.equal(completed.results[0].output, 5);
  assert.equal(counter.value, 1);
});

test("all tools are resolved before the first task side effect", async () => {
  const counter = { value: 0 };
  const runtime = new AgentRuntime({
    tools: makeTools(counter),
    policy: new PolicyEngine({ mode: "open" })
  });
  await assert.rejects(
    () => runtime.run({
      taskId: "t-preflight",
      steps: [
        { tool: "add", input: { a: 10, b: 20 } },
        { tool: "missing-tool", input: {} }
      ]
    }),
    /Tool not registered: missing-tool/
  );
  assert.equal(counter.value, 0);
});

test("malformed plan steps are rejected before execution", async () => {
  const counter = { value: 0 };
  const runtime = new AgentRuntime({
    tools: makeTools(counter),
    policy: new PolicyEngine({ mode: "open" })
  });
  await assert.rejects(
    () => runtime.run({ taskId: "t-invalid-step", steps: [{ tool: "add" }, null] }),
    /Invalid step at position 2/
  );
  assert.equal(counter.value, 0);
});

test("open policy skips approval-only input hashing", async () => {
  const runtime = new AgentRuntime({
    tools: makeTools(),
    policy: new PolicyEngine({ mode: "open" })
  });
  const result = await runtime.run({
    taskId: "t-no-approval-hash",
    steps: [{ tool: "add", input: { a: 8, b: 9 } }]
  });
  assert.equal(result.status, "completed");
  const policyEvent = result.audit.find(event => event.type === "policy.evaluated");
  assert.equal(policyEvent.inputDigest, undefined);
});

test("approval policies continue to bind exact input digests", async () => {
  const runtime = new AgentRuntime({
    tools: makeTools(),
    policy: new PolicyEngine({ mode: "confirm" }),
    verifyApproval
  });
  const pending = await runtime.run({
    taskId: "t-approval-hash",
    steps: [{ tool: "add", input: { a: 8, b: 9 } }]
  });
  assert.match(pending.pending.inputDigest, /^[a-f0-9]{64}$/);
  const result = await runtime.resume("t-approval-hash", approvalFor(pending));
  assert.equal(result.status, "completed");
});

test("observer failures do not interrupt task execution or erase internal audit", async () => {
  const runtime = new AgentRuntime({
    tools: makeTools(),
    policy: new PolicyEngine({ mode: "open" }),
    onEvent: () => { throw new Error("observer unavailable"); }
  });
  const result = await runtime.run({
    taskId: "t-observer-failure",
    steps: [{ tool: "add", input: { a: 6, b: 7 } }]
  });
  assert.equal(result.status, "completed");
  assert.equal(result.results[0].output, 13);
  assert.ok(result.audit.some(event => event.type === "task.started"));
  assert.ok(result.audit.some(event => event.type === "tool.completed"));
  assert.ok(result.audit.some(event => event.type === "task.completed"));
});

test("rejected async event observers do not block or fail task execution", async () => {
  const runtime = new AgentRuntime({
    tools: makeTools(),
    policy: new PolicyEngine({ mode: "open" }),
    onEvent: async () => { throw new Error("async observer unavailable"); }
  });
  const result = await runtime.run({
    taskId: "t-async-observer-failure",
    steps: [{ tool: "add", input: { a: 20, b: 22 } }]
  });
  assert.equal(result.status, "completed");
  assert.equal(result.results[0].output, 42);
  assert.ok(result.audit.some(event => event.type === "task.completed"));
});

test("workforce delegates to a named specialist and returns its result", async () => {
  const { AgentWorkforce } = await import("../src/index.js");
  const workforce = new AgentWorkforce({ reviewer: async () => ({ approved: true }) });
  await workforce.register({
    name: "research",
    role: "Find and summarize public information",
    execute: async (task, context) => ({ query: task.query, worker: context.worker })
  });
  const result = await workforce.delegate({
    worker: "research", taskId: "wf-1", task: { query: "MA Core" }
  });
  assert.deepEqual(result, {
    status: "completed", taskId: "wf-1", worker: "research",
    result: { query: "MA Core", worker: "research" },
    review: { status: "approved", approved: true, notes: "" }
  });
});

test("workforce enforces global and per-worker concurrency limits", async () => {
  const { AgentWorkforce } = await import("../src/index.js");
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const workforce = new AgentWorkforce({ maxConcurrent: 1, reviewer: async () => ({ approved: true }) });
  await workforce.register({ name: "clerk", role: "Routine tasks", execute: async () => { await gate; return "done"; } });
  const first = workforce.delegate({ worker: "clerk", taskId: "wf-2", task: {} });
  const busy = await workforce.delegate({ worker: "clerk", taskId: "wf-3", task: {} });
  assert.equal(busy.status, "busy");
  release();
  assert.equal((await first).status, "completed");
  assert.equal((await workforce.list())[0].active, 0);
});

test("workforce isolates specialist failures and rejects unknown workers", async () => {
  const { AgentWorkforce } = await import("../src/index.js");
  const workforce = new AgentWorkforce({ reviewer: async () => ({ approved: true }) });
  await workforce.register({ name: "checker", role: "Validation", execute: () => { throw new Error("failed"); } });
  const result = await workforce.delegate({ worker: "checker", taskId: "wf-4", task: {} });
  assert.equal(result.status, "failed");
  await assert.rejects(
    () => workforce.delegate({ worker: "missing", taskId: "wf-5", task: {} }),
    /Worker not registered/
  );
});


test("Skill capability policy binds declared labels only to host-owned tool allowlists", () => {
  const mapping = { "research.read": ["search.public", "fetch.public"] };
  const policy = new SkillCapabilityPolicy({ capabilities: mapping });
  mapping["research.read"].push("delete.data");
  const skill = {
    id: "ma.research", enabled: true, trusted: true,
    digest: "a".repeat(64), capabilities: ["research.read"]
  };
  assert.equal(policy.authorize({ skill, toolName: "search.public" }), true);
  assert.equal(policy.authorize({ skill, toolName: "delete.data" }), false);
  assert.equal(policy.authorize({ skill: { ...skill, trusted: false }, toolName: "search.public" }), false);
  assert.equal(policy.authorize({ skill: { ...skill, enabled: false }, toolName: "search.public" }), false);
  assert.equal(policy.authorize({ skill: { ...skill, digest: "bad" }, toolName: "search.public" }), false);
  assert.equal(policy.authorize({ skill: { ...skill, capabilities: ["admin.all"] }, toolName: "delete.data" }), false);
  assert.deepEqual(policy.list(), [{ capability: "research.read", tools: ["search.public", "fetch.public"] }]);
});

test("Skill capability policy rejects malformed or ambiguous host maps", () => {
  assert.throws(() => new SkillCapabilityPolicy({ capabilities: { "../admin": ["delete"] } }), /Invalid host capability/);
  assert.throws(() => new SkillCapabilityPolicy({ capabilities: { "research.read": ["search", "search"] } }), /Invalid host capability/);
  assert.throws(() => new SkillCapabilityPolicy({ capabilities: { "research.read": [] } }), /Invalid host capability/);
});

test("AgentRuntime blocks Skill-originated tool execution unless host capability authorizer grants it", async () => {
  let calls = 0;
  const tools = new ToolRegistry().register({
    name: "search.public", execute: () => { calls += 1; return "ok"; }
  });
  const policy = new SkillCapabilityPolicy({
    capabilities: { "research.read": ["search.public"] }
  });
  const skill = {
    id: "ma.research", enabled: true, trusted: true,
    digest: "b".repeat(64), capabilities: ["research.read"]
  };
  const authorizer = createSkillToolAuthorizer({
    registry: { loadEnabled: async id => id === skill.id ? { ...skill, evaluation: "clean", content: "guidance" } : null },
    policy
  });
  const runtime = new AgentRuntime({
    tools, policy: new PolicyEngine({ mode: "open" }), authorizeTool: authorizer
  });
  const allowed = await runtime.run({
    taskId: "skill-allowed", steps: [{ tool: "search.public", skillId: "ma.research" }]
  });
  assert.equal(allowed.status, "completed");
  assert.equal(calls, 1);

  await assert.rejects(
    () => runtime.run({ taskId: "skill-denied", steps: [{ tool: "search.public", skillId: "ma.unknown" }] }),
    PolicyDeniedError
  );
  assert.equal(calls, 1, "denied Skill calls must not execute");
});

test("ordinary host tasks remain compatible and do not require a Skill", async () => {
  let calls = 0;
  const tools = new ToolRegistry().register({ name: "host.safe", execute: () => ++calls });
  const runtime = new AgentRuntime({
    tools, policy: new PolicyEngine({ mode: "open" }),
    authorizeTool: async () => false
  });
  const result = await runtime.run({
    taskId: "host-only", steps: [{ tool: "host.safe" }]
  });
  assert.equal(result.status, "completed");
  assert.equal(calls, 1);
});


test("Worker capability policy isolates permissions by role and exact tool mapping", () => {
  const policy = new WorkerCapabilityPolicy({
    roleCapabilities: {
      research: ["research.read", "sources.verify"],
      data: ["data.read"],
      clerk: ["text.format"]
    },
    capabilityTools: {
      "research.read": ["search.public"],
      "data.read": ["dataset.read"],
      "text.format": ["document.format"]
    }
  });
  const skill = { id: "ma.research", enabled: true, trusted: true, digest: "a".repeat(64), capabilities: ["research.read"] };
  assert.equal(policy.authorize({ worker: "research", skill, toolName: "search.public" }), true);
  assert.equal(policy.authorize({ worker: "data", skill, toolName: "search.public" }), false);
  assert.equal(policy.authorize({ worker: "research", skill, toolName: "dataset.read" }), false);
  assert.deepEqual(policy.permissionsFor("clerk"), ["text.format"]);
  assert.deepEqual(policy.permissionsFor("unknown"), []);
});

test("Worker capability policy denies tools when host has not explicitly mapped a capability", () => {
  const policy = new WorkerCapabilityPolicy();
  const skill = { id: "ma.research", enabled: true, trusted: true, digest: "b".repeat(64), capabilities: ["research.read"] };
  assert.equal(policy.authorize({ worker: "research", skill, toolName: "search.public" }), false);
});

test("Skill isolation monitor quarantines after threshold and immediately on critical integrity signals", async () => {
  const quarantined = [];
  const events = [];
  let clock = 10000;
  const monitor = new SkillIsolationMonitor({
    threshold: 3, windowMs: 60000, clock: () => clock,
    quarantine: async id => quarantined.push(id),
    onEvent: async event => events.push(event)
  });
  assert.equal((await monitor.recordViolation({ skillId: "ma.one", worker: "research", reason: "denied" })).quarantined, false);
  clock += 1000;
  assert.equal((await monitor.recordViolation({ skillId: "ma.one", worker: "research", reason: "denied" })).quarantined, false);
  clock += 1000;
  assert.equal((await monitor.recordViolation({ skillId: "ma.one", worker: "research", reason: "denied" })).quarantined, true);
  assert.equal(monitor.isQuarantined("ma.one"), true);
  assert.deepEqual(quarantined, ["ma.one"]);
  assert.equal(events.length, 3);
  const immediate = await monitor.recordViolation({ skillId: "ma.tampered", worker: "data", severity: "critical", reason: "digest integrity mismatch" });
  assert.equal(immediate.quarantined, true);
  assert.deepEqual(quarantined, ["ma.one", "ma.tampered"]);
});

test("registry-backed Worker authorizer blocks persisted quarantine and quarantines integrity failures", async () => {
  const blocked = new Set(["ma.revoked"]);
  const quarantined = [];
  const monitor = new SkillIsolationMonitor({
    quarantine: async id => { quarantined.push(id); blocked.add(id); }
  });
  const securityStore = { isBlocked: async id => blocked.has(id) };
  const workerPolicy = new WorkerCapabilityPolicy({
    roleCapabilities: { research: ["research.read"] },
    capabilityTools: { "research.read": ["search.public"] }
  });
  const registry = {
    loadEnabled: async id => {
      if (id === "ma.tampered") throw new Error("Skill integrity verification failed");
      return { id, digest: "c".repeat(64), enabled: true, trusted: true, capabilities: ["research.read"] };
    }
  };
  const authorize = createWorkerSkillAuthorizer({ registry, securityStore, workerPolicy, monitor });
  assert.equal(await authorize({ skillId: "ma.good", toolName: "search.public", workerRole: "research" }), true);
  assert.equal(await authorize({ skillId: "ma.good", toolName: "search.public", workerRole: "data" }), false);
  assert.equal(await authorize({ skillId: "ma.revoked", toolName: "search.public", workerRole: "research" }), false);
  assert.equal(await authorize({ skillId: "ma.tampered", toolName: "search.public", workerRole: "research" }), false);
  assert.deepEqual(quarantined, ["ma.tampered"]);
});

test("AgentRuntime passes its fixed Worker role to the Skill authorizer", async () => {
  let received;
  const tools = new ToolRegistry().register({ name: "search.public", execute: () => "ok" });
  const runtime = new AgentRuntime({
    tools, policy: new PolicyEngine({ mode: "open" }), workerRole: "research",
    authorizeTool: async context => { received = context.workerRole; return true; }
  });
  const result = await runtime.run({
    taskId: "role-scoped-runtime",
    steps: [{ tool: "search.public", skillId: "ma.research" }]
  });
  assert.equal(result.status, "completed");
  assert.equal(received, "research");
});


test("D1 Skill security store persists quarantine and denies future use", async () => {
  const statements = [];
  let state = null;
  const db = {
    prepare(sql) {
      const statement = {
        sql, values: [],
        bind(...values) { this.values = values; return this; },
        run: async function() {
          statements.push({ sql, values: this.values });
          if (/INSERT INTO skill_security_state/.test(sql)) {
            state = {
              skill_id: this.values[0],
              status: sql.includes("VALUES (?, 'revoked'") ? "revoked" : "quarantined",
              reason: String(this.values[1] ?? ""),
              updated_at: this.values[2],
              quarantined_at: this.values[3],
              revision: state ? state.revision + 1 : 1
            };
          }
          if (/UPDATE skill_security_state/.test(sql)) {
            const [, skillId, expectedRevision] = this.values;
            if (state?.skill_id === skillId && state.revision === expectedRevision &&
                ["quarantined", "revoked"].includes(state.status)) {
              state = { ...state, status: "active", revision: state.revision + 1 };
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          }
          return { meta: { changes: 1 } };
        },
        first: async () => state
      };
      return statement;
    }
  };
  const { D1SkillSecurityStore } = await import("../src/d1-skill-security-store.js");
  const store = new D1SkillSecurityStore(db);
  assert.equal(await store.isBlocked("ma.skill"), false);
  await store.quarantine("ma.skill", "Repeated policy violations");
  assert.equal(await store.isBlocked("ma.skill"), true);
  // A fresh isolate/store instance reads the same durable deny state.
  const restartedStore = new D1SkillSecurityStore(db);
  assert.equal(await restartedStore.isBlocked("ma.skill"), true);
  // Two Worker isolates can report the same Skill concurrently; the shared
  // upsert keeps one row and advances its generation for each transition.
  await Promise.all([
    store.quarantine("ma.skill", "Worker A alert"),
    restartedStore.quarantine("ma.skill", "Worker B alert")
  ]);
  assert.equal(state.revision, 3);
  assert.match(statements[0].sql, /ON CONFLICT\(skill_id\) DO UPDATE/);
  await store.recordEvent({ skillId: "ma.skill", worker: "research", severity: "critical", reason: "digest mismatch" });
  assert.match(statements[3].sql, /INSERT INTO skill_security_events/);
  await assert.rejects(() => store.clearAfterReview("ma.skill"), /Explicit security review/);
  assert.equal((await store.clearAfterReview("ma.skill", { reviewed: true, expectedRevision: 3 })).status, "active");
});


test("role-bound Worker AgentRuntime factory requires the complete security boundary", async () => {
  const { createWorkerAgentRuntime, WorkerCapabilityPolicy, SkillIsolationMonitor } = await import("../src/index.js");
  const registry = { loadEnabled: async id => ({
    id, digest: "d".repeat(64), enabled: true, trusted: true, capabilities: ["research.read"]
  }) };
  const securityStore = { isBlocked: async () => false };
  const workerPolicy = new WorkerCapabilityPolicy({
    roleCapabilities: { research: ["research.read"], data: ["data.read"] },
    capabilityTools: { "research.read": ["search.public"] }
  });
  const monitor = new SkillIsolationMonitor({ quarantine: async () => {} });
  const tools = new ToolRegistry().register({ name: "search.public", execute: () => "ok" });
  const runtime = createWorkerAgentRuntime({
    workerRole: "research", tools, policy: new PolicyEngine({ mode: "open" }),
    registry, securityStore, workerPolicy, monitor
  });
  const result = await runtime.run({
    taskId: "factory-role-bound",
    steps: [{ tool: "search.public", skillId: "ma.research" }]
  });
  assert.equal(result.status, "completed");
  assert.throws(() => createWorkerAgentRuntime({
    workerRole: "root", tools, policy: new PolicyEngine({ mode: "open" }),
    registry, securityStore, workerPolicy, monitor
  }), /Worker role is not present in the host permission policy/);
});


test("Skill isolation uses persisted rolling violations across isolate restarts", async () => {
  let persistentCount = 2;
  let quarantined = false;
  const monitor = new SkillIsolationMonitor({
    threshold: 3,
    quarantine: async () => { quarantined = true; },
    onEvent: async () => { persistentCount += 1; },
    countRecent: async () => persistentCount
  });
  const result = await monitor.recordViolation({
    skillId: "ma.cross.restart", worker: "research", reason: "repeated policy denial"
  });
  assert.equal(result.violations, 3);
  assert.equal(result.quarantined, true);
  assert.equal(quarantined, true);
});


test("Skill monitor quarantines immediately when security event persistence fails", async () => {
  const quarantined = [];
  const monitor = new SkillIsolationMonitor({
    threshold: 3,
    quarantine: async id => { quarantined.push(id); },
    onEvent: async () => { throw new Error("D1 event insert failed"); }
  });
  const result = await monitor.recordViolation({
    skillId: "ma.audit.failure", worker: "research", reason: "policy denial"
  });
  assert.equal(result.quarantined, true);
  assert.equal(result.revoked, true);
  assert.deepEqual(quarantined, ["ma.audit.failure"]);
  assert.equal(monitor.isQuarantined("ma.audit.failure"), true);
});


test("D1 Skill security store fails closed for unknown or corrupt persisted states", async () => {
  const db = {
    prepare() {
      return {
        bind() { return this; },
        first: async () => ({ status: "unexpected-state" })
      };
    }
  };
  const { D1SkillSecurityStore } = await import("../src/d1-skill-security-store.js");
  const store = new D1SkillSecurityStore(db);
  assert.equal(await store.isBlocked("ma.corrupt.state"), true);
});


test("Skill revoked during policy evaluation is blocked immediately before tool execution", async () => {
  let authorizations = 0;
  let toolCalls = 0;
  let revoked = false;
  const tools = new ToolRegistry().register({
    name: "search.public", execute: () => { toolCalls += 1; return "must not run"; }
  });
  const runtime = new AgentRuntime({
    tools,
    policy: new PolicyEngine({ mode: "open" }),
    workerRole: "research",
    onEvent: event => { if (event.type === "policy.evaluated") revoked = true; },
    authorizeTool: async context => {
      authorizations += 1;
      return context.phase !== "pre-execution" || !revoked;
    }
  });
  await assert.rejects(
    () => runtime.run({
      taskId: "skill-revoked-at-execution-boundary",
      steps: [{ tool: "search.public", skillId: "ma.research" }]
    }),
    error => error instanceof PolicyDeniedError &&
      /security state no longer permits execution/.test(error.message)
  );
  assert.equal(authorizations, 2, "the runtime must perform the initial and final authorization checks");
  assert.equal(toolCalls, 0, "a revoked Skill must not reach tool.execute");
});


test("running task cancellation propagates AbortSignal to the active tool", async () => {
  let enteredResolve;
  let aborted = false;
  const entered = new Promise(resolve => { enteredResolve = resolve; });
  const tools = new ToolRegistry().register({
    name: "slow.abortable",
    execute: async (_input, { signal }) => {
      enteredResolve();
      await new Promise((resolve, reject) => {
        if (signal.aborted) return reject(signal.reason);
        signal.addEventListener("abort", () => {
          aborted = true;
          reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
        }, { once: true });
      });
      return "unreachable";
    }
  });
  const runtime = new AgentRuntime({ tools, policy: new PolicyEngine({ mode: "open" }) });
  const running = runtime.run({ taskId: "t-running-cancel", steps: [{ tool: "slow.abortable" }] });
  await entered;
  assert.equal(runtime.cancel("t-running-cancel"), true);
  const result = await running;
  assert.equal(aborted, true);
  assert.equal(result.status, "cancelled");
  assert.ok(result.audit.some(event => event.type === "task.cancelled"));
});

test("external AbortSignal cancels a running task and prevents later steps", async () => {
  let enteredResolve;
  let firstToolAborted = false;
  let secondToolCalls = 0;
  const entered = new Promise(resolve => { enteredResolve = resolve; });
  const tools = new ToolRegistry()
    .register({
      name: "slow.external",
      execute: async (_input, { signal }) => {
        enteredResolve();
        await new Promise((resolve, reject) => {
          signal.addEventListener("abort", () => {
            firstToolAborted = true;
            reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
          }, { once: true });
        });
      }
    })
    .register({ name: "later.step", execute: () => { secondToolCalls += 1; } });
  const runtime = new AgentRuntime({ tools, policy: new PolicyEngine({ mode: "open" }) });
  const aborter = new AbortController();
  const running = runtime.run({
    taskId: "t-external-cancel",
    signal: aborter.signal,
    steps: [{ tool: "slow.external" }, { tool: "later.step" }]
  });
  await entered;
  aborter.abort();
  const result = await running;
  assert.equal(firstToolAborted, true);
  assert.equal(secondToolCalls, 0);
  assert.equal(result.status, "cancelled");
});
