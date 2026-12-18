# Node Child-Process Policy Evaluator

## Purpose

`NodeChildProcessExecutor` is a concrete implementation of the executor
contract used by `IsolatedPolicyProvider`. Each evaluation runs in a fresh
Node.js child process. The parent bounds serialized input/output size and
wall-clock time, and kills the child process on timeout or caller cancellation.

## Trusted evaluator module

Configure an absolute filesystem path or `file:` URL to a **trusted,
reviewed evaluator module**. The module must export `evaluate(payload)`, or
a default function. The child receives only the versioned JSON policy payload
over IPC. The evaluator module path is configuration, not user input.

Example:

```js
import { IsolatedPolicyProvider } from "./isolated-policy-provider.js";
import { NodeChildProcessExecutor } from "./node-child-process-executor.js";

const executor = new NodeChildProcessExecutor({
  evaluatorModule: new URL("./my-policy-evaluator.js", import.meta.url).href,
  timeoutMs: 1000,
  maxInputBytes: 64 * 1024,
  maxOutputBytes: 64 * 1024
});
const policyProvider = new IsolatedPolicyProvider({ executor });
```

## Guarantees

- One child process per evaluation; no shared evaluator process state.
- JSON IPC only; executable tool functions and runtime capabilities are not sent.
- Input and output byte limits are checked.
- Timeout and parent AbortSignal cause child termination.
- Child startup, module loading, IPC, and evaluator errors reject; the runtime
  must fail closed.
- No third-party dependency is added.

## Security boundary — important

A child process is a **process isolation and termination boundary**, not a
complete security sandbox. By default it may still inherit the same OS user,
filesystem permissions, environment variables, and network access as its
parent. A hostile evaluator could read accessible files, use available
credentials, or make network requests before it is killed.

Only load reviewed evaluator modules. Before executing untrusted policy code,
add and verify OS-level controls such as a dedicated least-privilege identity,
restricted filesystem access, disabled or allowlisted network access, and
enforced CPU/memory limits. Windows Job Objects/AppContainer or Linux
namespaces/seccomp/cgroups may be suitable building blocks, but are not
configured by this module.

This executor is Node.js-specific and is deliberately not re-exported from
the cross-platform package entrypoint. Cloudflare Workers need a separate
service/Worker executor with independently verified resource and termination
semantics.
