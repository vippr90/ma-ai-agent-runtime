# MA-AI Agent Runtime

A provider-neutral, policy-governed runtime for executing tool-using AI agent plans.

[![CI](https://github.com/vippr90/ma-ai-agent-runtime/actions/workflows/ci.yml/badge.svg)](https://github.com/vippr90/ma-ai-agent-runtime/actions/workflows/ci.yml)

- **Version:** 0.1.0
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

Run locally:

```bash
node --test
node examples/basic-agent.js
```

## Policy modes

| Mode | Behavior |
|---|---|
| `open` | Registered tools may execute unless explicitly denied |
| `confirm` | Each tool call pauses until matching explicit approval is supplied |
| `restricted` | Only tools in the allowlist may execute |

Approval is supplied to the run call:

```js
await runtime.run({
  taskId: "task-42",
  steps: [{ tool: "send_message", input: { text: "Hello" } }],
  approval: { taskId: "task-42", toolName: "send_message", approved: true }
});
```

The approval must match both the task and tool. A caller-provided object is an application-level signal, not cryptographic proof of identity. Production applications must authenticate approvers outside this library.

## Architecture

1. A planner (human or AI model) produces a sequence of tool steps.
2. The runtime resolves each tool through the registry.
3. The policy engine allows, denies, or pauses execution.
4. Approved tools execute sequentially.
5. The runtime returns results and an in-memory audit trail.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Security boundary

**This MVP is not a sandbox.** Registered tool implementations run with the permissions of the host process. Do not register arbitrary shell, filesystem, network, payment, or account-management tools without least-privilege isolation, input validation, timeouts, and external authorization.

The audit trail is in-memory and is not tamper-proof or persistent. Production deployments should add durable append-only storage, authenticated approval channels, schema validation, cancellation, per-tool timeouts, and process isolation.

## Roadmap

- [x] Tool registry
- [x] Policy modes and explicit approval gate
- [x] Step limits and audit events
- [x] Built-in Node.js test suite
- [ ] JSON Schema validation
- [ ] Per-tool timeout and cancellation
- [ ] Persistent audit adapter
- [ ] Provider adapters (OpenAI-compatible and local models)
- [ ] MA-PhoneBridge integration
- [ ] Signed policy bundles

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Never commit API keys, access tokens, personal data, or production secrets.
