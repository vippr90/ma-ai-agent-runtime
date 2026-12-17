# MA Agent Workforce (foundation)

The workforce is a small, provider-neutral delegation layer for specialist workers.

## Current capability

- Register named specialists with a clear role and an execution function.
- Delegate a bounded task to one specialist.
- Enforce a global concurrency limit and a per-specialist limit.
- Return structured `completed`, `busy`, or `failed` results.
- Isolate a specialist exception so it does not crash the coordinator.
- Pass an AbortSignal through to a specialist adapter when supplied.

## Important boundary

This is the workforce coordinator, not a collection of autonomous AI models yet. A registered specialist becomes AI-powered only when its `execute` function is connected to an eligible model adapter. No provider, API key, model, cloud resource, or paid service is selected or activated by this package.

The current implementation is in-process and memory-only. It does not survive process restarts, does not schedule background work while the host is offline, and does not provide process isolation. Do not register unrestricted shell, filesystem, account, payment, or other sensitive tools. Keep approval and policy checks at the execution boundary.

## Minimal example

```js
import { AgentWorkforce } from "./src/index.js";

const workforce = new AgentWorkforce({ maxConcurrent: 3 });
workforce.register({
  name: "summarizer",
  role: "Summarize supplied text",
  execute: async (task, context) => {
    // Connect an approved model adapter here.
    return { received: task.text, taskId: context.taskId };
  }
});

const result = await workforce.delegate({
  worker: "summarizer",
  taskId: "job-001",
  task: { text: "..." }
});
```

## Next gates

1. Add input/output size limits and per-worker timeout handling.
2. Connect only model adapters that pass MA's free-eligibility and security checks.
3. Route sensitive actions through the existing PolicyEngine and explicit approval.
4. Add persistent queue/recovery only after storage eligibility, schema, and restart tests are verified.
5. Benchmark coordination overhead before increasing worker count.
