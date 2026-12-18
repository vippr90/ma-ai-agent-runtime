# MA Isolated Policy Evaluator Boundary

## Purpose

External policy engines such as OPA-Wasm must not run on the agent runtime's
execution path without a separately controlled execution environment. This
module provides a provider adapter boundary with bounded JSON input, explicit
cancellation, timeout handling, strict decision normalization, and fail-closed
behavior.

## Executor contract

Supply an executor with:

```js
{
  evaluate(payload, { signal }) {
    // Evaluate inside a separately isolated execution environment.
    // Abort must terminate the isolated evaluation, not merely ignore its result.
  }
}
```

The executor is a trusted infrastructure component. It must enforce its own
CPU, memory, and wall-clock limits and must terminate the worker/process/isolate
when the signal is aborted. A Promise timeout alone cannot stop synchronous
WebAssembly or JavaScript already running on the same event loop.

**Important:** `IsolatedPolicyProvider` is not itself a sandbox. It cannot
prove that an injected executor really isolates code, and it does not make an
in-process executor safe. Do not connect an untrusted policy bundle until a
platform-specific executor with enforceable termination and resource limits
has been implemented and tested.

## Input contract

The adapter sends a JSON-compatible object with schema version
`ma.policy.input.v1`. It contains only tool metadata, task ID, approval
context, and an optional policy bundle version. The executable tool function,
runtime object, host APIs, credentials, and unrestricted capabilities are not
included.

The serialized input is limited by `maxInputBytes` (default 64 KiB). Decisions
are normalized to `allow`, `deny`, or `confirm`; malformed decisions reject
and are denied by AgentRuntime.

## Cancellation and failure

- Default evaluation timeout: 1 second.
- Parent cancellation is forwarded to the executor's AbortSignal.
- Timeout aborts the executor signal and rejects evaluation.
- The executor must treat abort as a termination request and confirm that its
  isolated worker has stopped before reusing it.
- There is no permissive fallback. Runtime policy errors fail closed.

## Platform implementation requirements

### Node.js

Use a separately killable child process for policies that are not trusted.
A worker thread can be terminated, but it shares the host process and is not a
security boundary against hostile code. Apply OS-level restrictions to the
child process (least-privilege identity, filesystem/network restrictions,
memory/CPU limits) before treating it as a security sandbox.

### Cloudflare Workers

Use a separately deployed Worker/service boundary with explicit resource and
network restrictions. Do not assume that racing a Promise against a timeout
interrupts synchronous Wasm evaluation in the same isolate. Verify platform
limits and termination semantics before production use.

## OPA-Wasm adoption gate

Before an OPA adapter is enabled:
1. Pin and verify the policy SDK and OPA compiler versions.
2. Verify Wasm ABI major/minor versions; reject missing or unsupported ABI.
3. Restrict allowed built-ins and test every required built-in in Wasm.
4. Verify the policy bundle's provenance, digest, version, and signature.
5. Enforce input, memory, CPU, and wall-clock limits in the executor.
6. Test undefined results, evaluation errors, malformed outputs, timeout,
   cancellation, and worker termination.
7. Run the same authorization corpus against the local policy engine and OPA.
8. Keep OPA optional; the built-in local provider remains available.

No OPA package, remote service, or paid dependency is introduced by this
boundary.
