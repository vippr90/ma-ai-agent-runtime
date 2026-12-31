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
- [x] Bounded JSON Schema input validation (object/array/scalar types, required fields, strict additional properties, enums, constants and basic bounds)
- [ ] Per-tool timeout and cancellation signals
- [ ] Persistent audit and pending-task adapters
- [ ] Provider adapters (OpenAI-compatible and local models)
- [ ] MA-PhoneBridge integration
- [ ] Signed policy bundles

## Self-healing

The existing Cloud Worker now includes a scheduled, bounded reconciliation pass for provably inconsistent task state. It repairs orphaned running steps under terminal tasks and clears lease metadata from non-running tasks. It does not retry provider calls, replay external actions, change permissions, or delete data. Administrators can trigger it with `POST /api/system/self-healing`. See [Self-Healing documentation](docs/SELF-HEALING.md) and [Self-Healing Intelligence](docs/SELF-HEALING-INTELLIGENCE.md).

## Self-diagnostics

The Cloud Worker provides an administrator-only, read-only health report at `GET /api/system/diagnostics`. It checks core D1 tables, task lifecycle counts, expired task leases, suspended agents, and diagnostic query failures. It never returns memory contents or secrets and does not mutate production state. See [Self-Diagnostics documentation](docs/SELF-DIAGNOSTICS.md).

## Multi-Intelligence Network (MA-MIN)

MA-MIN adds concurrent multi-provider inference through a small, dependency-free adapter layer. Supported protocols are OpenAI-compatible chat completions, Ollama, Anthropic Messages, and Google Gemini. Provider credentials are supplied by the host application and are never stored by the library.

```js
import { MultiIntelligenceNetwork } from "./src/index.js";

const network = new MultiIntelligenceNetwork()
  .register({ id: "local", type: "ollama", baseUrl: "http://127.0.0.1:11434", model: "qwen2.5" })
  .register({ id: "hosted", type: "openai-compatible", baseUrl: process.env.MA_AI_BASE_URL, model: process.env.MA_AI_MODEL, apiKey: process.env.MA_AI_API_KEY });

const result = await network.consult({ prompt: "Review this proposal.", minResponses: 1 });
```

Calls run concurrently; individual provider failures are isolated and returned separately. Set `minResponses` to define the required quorum. A quorum is not proof of correctness. See [MA-MIN documentation](docs/MA-MIN.md) and [security checklist](docs/MA-MIN-SECURITY.md). Hosted providers may charge fees; no provider is activated automatically. Ollama supports local zero-API-cost inference.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Never commit API keys, access tokens, personal data, or production secrets.


## Multi-AI Workforce\n\nThe administrator-only `POST /api/team/dispatch` endpoint assigns an objective to four distinct active specialist agents (researcher, analyst, worker and supervisor), verifies the dependency graph, and queues a durable collaboration task for the existing Cloudflare scheduler. The companion `POST /api/team/auto-dispatch` endpoint uses a deterministic, no-inference classifier to keep bounded requests on a single-agent path and automatically queue complex or higher-impact objectives for the team. Each phase uses the existing MA-MIN provider configuration and per-agent quotas; no paid provider or new service is enabled. See [MA Multi-AI Workforce](docs/MA-MULTI-AI-WORKFORCE.md).\n\n## MA Core MCP Bridge

The Cloud Worker exposes a stateless, supervisor-only MCP endpoint for dispatching team objectives and reading task progress. It uses an allowlist of five tools, requires dedicated `tasks:dispatch` and `tasks:read` credential scopes, and never accepts the administrator token. Open `/mcp-setup` on the deployed Worker to create/rotate the limited credential, then see [MA Core MCP Bridge](docs/MA-CORE-MCP-BRIDGE.md) for protocol, security and client setup.

## Self-Healing Intelligence

The Cloud Worker records privacy-minimized incidents from unhandled API failures, task-step failures and scheduled reconciliation errors. Incidents are grouped by source and normalized error code, then classified with deterministic repair guidance. The administrator-only `GET /api/system/incidents` endpoint returns bounded open incidents. `GET /api/system/repair-plan/{incidentId}` creates an evidence-led, advisory-only root-cause and remediation plan. Raw exception messages, stack traces, prompts, request bodies, credentials, provider responses and memory contents are excluded. The first release does not execute AI-generated patches or perform arbitrary automatic repairs; code changes must pass isolated CI and independent verification.
