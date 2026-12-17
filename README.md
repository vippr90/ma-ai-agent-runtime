# MA-AI Agent Runtime

A provider-neutral, policy-governed runtime for executing tool-using AI agent plans.

[![CI](https://github.com/vippr90/ma-ai-agent-runtime/actions/workflows/ci.yml/badge.svg)](https://github.com/vippr90/ma-ai-agent-runtime/actions/workflows/ci.yml)

- **Version:** 0.2.0
- **Runtime:** Node.js 20+
- **Dependencies:** zero runtime dependencies
- **License:** MIT

## Why this project exists

An AI model may propose an action, but a dependable system needs a separate execution boundary to decide which tools may run, when human approval is required, how much work is permitted, and what happened.

MA-AI Agent Runtime is that boundary. It does not call an LLM itself. Connect any hosted or local model by translating its proposed plan into a sequence of registered tool calls.

## Features

- Provider-neutral tool registry
- Three policy modes: `open`, `confirm`, and `restricted`
- Explicit approval bound to the exact task ID and tool name
- Safe in-process pause/resume: completed steps are not replayed
- Single-use approval for one matching tool call
- Cancellation of tasks awaiting approval
- Maximum step limit
- Structured lifecycle and audit events
- Tool failure capture
- Zero third-party runtime dependencies

## Quick start

```js
import { AgentRuntime, ToolRegistry, PolicyEngine } from "./src/index.js";

const tools = new ToolRegistry();
tools.register({
  name: "greet",
  description: "Return a greeting",
  execute: ({ name }) => `Hello, ${name}!`
});

const runtime = new AgentRuntime({
  tools,
  policy: new PolicyEngine({ mode: "open" }),
  maxSteps: 5
});

const result = await runtime.run({
  taskId: "hello-001",
  steps: [{ tool: "greet", input: { name: "MA" } }]
});
console.log(result);
```

## Human approval and safe resume

Use `confirm` for workflows that must pause before each tool call. The runtime stores the pending execution state in memory. After the application authenticates an approver, resume the same task:

```js
const pending = await runtime.run({ taskId: "task-42", steps });
if (pending.status === "awaiting_approval") {
  const result = await runtime.resume("task-42", {
    taskId: "task-42",
    toolName: pending.pending.tool,
    approved: true
  });
}
```

A resume continues at the paused step; it does **not** replay earlier completed steps. Approval is single-use and must match both task ID and tool name. A later protected step pauses again. Use `runtime.cancel(taskId)` to discard an in-memory pending task.

The runtime's approval object is an application-level signal, not cryptographic proof of identity. Production applications must authenticate approvers outside this library.

## Policy modes

| Mode | Behavior |
|---|---|
| `open` | Registered tools may execute unless explicitly denied |
| `confirm` | Each tool call pauses until matching explicit approval is supplied |
| `restricted` | Only tools in the allowlist may execute |

## Architecture

1. A planner (human or AI model) produces a sequence of tool steps.
2. The runtime resolves each tool through the registry.
3. The policy engine allows, denies, or pauses execution.
4. Approved tools execute sequentially.
5. Paused tasks can resume from the exact pending step or be cancelled.
6. The runtime returns results and an in-memory audit trail.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Security boundary

**This MVP is not a sandbox.** Registered tool implementations run with the permissions of the host process. Do not register arbitrary shell, filesystem, network, payment, or account-management tools without least-privilege isolation, input validation, timeouts, and external authorization.

Pending task state and the audit trail are in-memory, not persistent or tamper-proof. A process restart loses pending tasks. Production deployments should add durable append-only storage, authenticated approval channels, schema validation, cancellation persistence, per-tool timeouts, and process isolation.

## Roadmap

- [x] Tool registry
- [x] Policy modes and explicit approval gate
- [x] Safe pause/resume without replaying completed steps
- [x] Pending task cancellation
- [x] Step limits and audit events
- [x] Built-in Node.js test suite
- [ ] JSON Schema validation
- [ ] Per-tool timeout and cancellation signals
- [ ] Persistent audit and pending-task adapters
- [ ] Provider adapters (OpenAI-compatible and local models)
- [ ] MA-PhoneBridge integration
- [ ] Signed policy bundles

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Never commit API keys, access tokens, personal data, or production secrets.


## Skill lifecycle controller

`SkillLifecycleController` is the single runtime orchestration boundary for Skill authorization and lifecycle transitions. It composes the Cloud Skill Registry, persistent security store, Worker capability policy and isolation monitor.

- `authorize({ skillId, toolName, workerRole })` checks persistent revocation/quarantine first, then isolate-local quarantine, verified Registry loading and the exact Worker-role/tool mapping.
- `enable(skillId, { trust: true, expectedDigest, acceptFindings? })` requires explicit human trust and a matching reviewed SHA-256 digest.
- `quarantine(skillId, reason?)` and `revoke(skillId, reason?)` persist the deny state before attempting to disable the Registry descriptor. A Registry outage therefore cannot make a blocked Skill eligible for authorization.
- `restoreAfterReview(skillId, { reviewed: true })` requires current integrity verification and a non-blocking static evaluation. It clears the security block but deliberately leaves the Skill disabled; a separate digest-bound enable decision is still required.

The controller coordinates existing components rather than replacing their responsibilities: the Registry owns package/trust metadata, the security store owns durable deny state, the monitor owns violation thresholds and immediate isolate-local quarantine, and the Worker policy owns capability-to-tool authorization. Skill instructions are never executed by this controller.


### Lifecycle fail-closed guarantees

The lifecycle authorization path checks the persistent deny state both before and after Registry loading. This second check narrows the race where a Skill is quarantined or revoked while its package is being resolved. A failed persistent-state read denies authorization; monitoring failures cannot turn that denial into an allow.

The isolation monitor treats failure to persist a security event as a security incident: it quarantines the Skill in the current isolate immediately and attempts the durable quarantine callback. The D1 security store treats only an explicit `active` record as unblocked; unknown or malformed persisted statuses are blocked by default.

Regression coverage includes slow Registry-load/quarantine races, D1 read outages, Registry disable failures after durable revocation, digest changes during restoration, audit persistence failure, and unknown persisted security states.


Authorization adapters must return an explicit boolean: only `isBlocked() === false` and `workerPolicy.authorize() === true` permit progress. Undefined, malformed or truthy non-boolean responses are denied.


### Concurrent Skill security transitions

The D1 security-state row carries a monotonic `revision`. Quarantine and revoke advance it atomically; reviewed restoration captures the revision before integrity review and clears the block only with a conditional update against that exact revision. A concurrent quarantine/revoke therefore wins over a stale restore. The additive migration is `0007_skill_security_revision.sql`; it is source-only until separately reviewed and applied through an approved migration process.


### Last-moment Skill execution authorization

For Skill-originated tool calls, the runtime checks the full Skill trust, digest, capability and Worker-role policy before policy evaluation. After any approval/policy work and immediately before invoking the tool, it performs a second lightweight check against the shared durable deny state and the isolate-local quarantine monitor. This final check does not reload the package. If the security store is unavailable, returns an unknown state, or reports a block, the tool is not invoked. Host-originated tasks without a `skillId` retain their existing path.

This narrows the authorization-to-execution race without adding a distributed lock or an extra package load. It is a last-moment deny-state check, not a transactional lease held for the entire tool operation: a revoke that lands after the final check cannot retroactively stop an already-started external operation. Tools requiring stronger cancellation semantics must implement their own idempotency/cancellation or transactional guard at the external side-effect boundary.


The runtime invokes the tool synchronously immediately after the final deny-state check; the `tool.started` observer notification is emitted after invocation begins. This prevents a synchronous event observer from creating a revoke between the last authorization check and the tool call itself.


### Running task cancellation

`AgentRuntime.run({ taskId, steps, signal })` accepts an optional standard `AbortSignal`. `runtime.cancel(taskId)` now aborts an active task as well as cancelling a task waiting for approval. The signal is passed to each tool as `context.signal`; abort-aware tools should stop their own in-flight work promptly. If a tool ignores cancellation and later resolves, the runtime records that completed step, returns `cancelled`, and does not start subsequent steps. This is cooperative cancellation, not a rollback: an external side effect already accepted by a tool cannot be undone by the runtime.


### Durable Workforce task cancellation

The authenticated endpoint `POST /api/workforce/tasks/{taskId}/cancel` cancels queued or running work. D1 changes the queue row and any nonterminal worker profile in one batch, clears the lease, and prevents stale runners from finalizing the task. A runner whose heartbeat discovers the cancelled lease aborts its worker signal and reports `cancelled`. Cancellation is refused when a durable completed/reviewable specialist result already exists, preserving restart reconciliation. The API remains behind the existing Workforce feature flag and authentication boundary.
