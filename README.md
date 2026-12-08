# MA-AI Agent Runtime

A provider-neutral, policy-governed runtime for executing tool-using AI agent plans.

[![CI](https://github.com/vippr90/ma-ai-agent-runtime/actions/workflows/ci.yml/badge.svg)](https://github.com/vippr90/ma-ai-agent-runtime/actions/workflows/ci.yml)

- **Version:** 0.3.0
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
- Maximum step limit and structured lifecycle/audit events
- Skill Registry adapter for list, inspect, integrity verification, and host-controlled invocation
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

## Skill Registry integration

The `registerSkillAgentTools()` adapter adds `ma.skills.list`, `ma.skills.inspect`, and `ma.skills.invoke`. It checks explicit Registry trust, re-verifies the installed digest, runs static evaluation, and checks recorded provenance when the Registry exposes that API. Skill package entrypoints are **never** imported: execution requires a separately reviewed, host-provided executor.

See [Skill integration guide](docs/skill-integration.md) for setup, approval policy, and limitations. The adapter uses dependency injection and does not require a published npm dependency on the Registry.

## Human approval and safe resume

Use `confirm` for workflows that must pause before each tool call. After the application authenticates an approver, resume the same task:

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

A resume continues at the paused step; it does **not** replay earlier completed steps. Approval is single-use and must match both task ID and tool name. The approval object is an application-level signal, not cryptographic proof of identity; production applications must authenticate approvers externally.

## Policy modes

| Mode | Behavior |
|---|---|
| `open` | Registered tools may execute unless explicitly denied |
| `confirm` | Each tool call pauses until matching explicit approval is supplied |
| `restricted` | Only tools in the allowlist may execute |

## Security boundary

**This MVP is not a sandbox.** Registered tool implementations run with the permissions of the host process. Do not register arbitrary shell, filesystem, network, payment, or account-management tools without least-privilege isolation, input validation, timeouts, and external authorization.

The Registry adapter does not enforce manifest permission declarations and does not execute Skill package entrypoints. Pending task state and audit records remain in-memory, not persistent or tamper-proof. Production deployments need authenticated approvals, durable audit storage, per-tool timeouts, and process isolation.

## Roadmap

- [x] Tool registry, policy modes, explicit approval gate
- [x] Safe pause/resume without replaying completed steps
- [x] Pending task cancellation, step limits, and audit events
- [x] Built-in Node.js test suite
- [x] Skill Registry adapter with trust, integrity, and static-evaluation gates
- [ ] JSON Schema validation
- [ ] Per-tool timeout and cancellation signals
- [ ] Persistent audit and pending-task adapters
- [ ] Provider adapters (OpenAI-compatible and local models)
- [ ] MA-PhoneBridge integration
- [ ] Signed policy bundles

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Never commit API keys, access tokens, personal data, or production secrets.
