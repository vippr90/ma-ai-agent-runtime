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
import { AgentRuntime, ToolRegistry, PolicyEngine, JsonFileTaskStore } from "./src/index.js";

const tools = new ToolRegistry();
tools.register({
  name: "greet",
  description: "Return a greeting",
  execute: ({ name }) => `Hello, ${name}!`
});

const runtime = new AgentRuntime({
  tools,
  policy: new PolicyEngine({ mode: "open" }),
  maxSteps: 5,
  store: new JsonFileTaskStore("./var/tasks")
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

Without a configured store, pending task state and audit records remain in memory. With `JsonFileTaskStore`, snapshots survive process restarts. The adapter is for a single runtime process on a local filesystem; it is not a multi-process database, encrypted store, or tamper-proof audit log. Production deployments still need authenticated approval channels, schema validation, per-tool timeouts, process isolation, and backups.

## Roadmap

- [x] Tool registry
- [x] Policy modes and explicit approval gate
- [x] Safe pause/resume without replaying completed steps
- [x] Pending task cancellation
- [x] Step limits and audit events
- [x] Built-in Node.js test suite
- [ ] JSON Schema validation
- [ ] Per-tool timeout and cancellation signals
- [x] Atomic JSON task-state persistence adapter
- [x] Restart recovery for pending approvals
- [x] Conservative crash handling for uncertain in-flight tool calls
- [ ] Provider adapters (OpenAI-compatible and local models)
- [ ] MA-PhoneBridge integration
- [ ] Signed policy bundles

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Never commit API keys, access tokens, personal data, or production secrets.
