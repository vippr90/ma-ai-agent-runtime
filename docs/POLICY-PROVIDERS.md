# MA Policy Provider Contract

MA's runtime accepts a policy provider that decides whether a registered tool may execute. A provider never executes the tool and cannot grant itself additional capabilities.

## Contract

A provider implements:

```js
async evaluate(tool, context) {
  return {
    decision: "allow" | "deny" | "confirm",
    reason: "human-readable explanation",
    policyVersion: "optional-version"
  };
}
```

The return value may be synchronous or asynchronous. The runtime validates every decision and applies a configurable evaluation timeout (default: 5 seconds). The provider receives an `AbortSignal` in `context.signal`; providers should stop work when it is aborted. Missing, malformed, unknown, timed-out, or failed evaluations are denied before the tool is invoked (**fail closed**).

## Compatibility

- Existing `PolicyEngine` objects remain accepted through the legacy `policy` constructor option.
- New integrations should use `policyProvider`.
- `LocalPolicyProvider` adapts the built-in `PolicyEngine` without adding a dependency.
- `PolicyProvider` is a small abstract base class for custom providers; plain objects with an `evaluate` function are also supported.

## Provider boundaries

A provider receives a frozen metadata-only tool descriptor (`name`, `description`, `inputSchema`, and `tags`) plus task context. The executable `tool.execute` function is never passed to the provider. It must not receive secrets or unrestricted host capabilities. The runtime remains responsible for tool registration, step limits, approvals, and execution. A provider decision of `confirm` pauses for the existing explicit approval flow; it does not execute the tool.

Provider failures and invalid decisions produce a denial. Do not implement a permissive fallback when OPA, Cedar, a policy bundle, or a remote policy service is unavailable.

## OPA/Cedar adapter requirements

An eventual adapter must:
- Map MA's stable tool/task/worker identity fields into a versioned JSON input schema.
- Return only normalized `allow`, `deny`, or `confirm` decisions.
- Include a policy version in audit events.
- Respect `context.signal`, enforce adapter-level timeouts, and fail closed on evaluation errors.
- Avoid network access from the core runtime; remote evaluation belongs in an optional adapter.
- Be tested against the same authorization corpus as the local provider.

OPA supports REST and WebAssembly evaluation. A Wasm adapter is a candidate for in-process evaluation, but its SDK/runtime and supported built-ins must be audited and pinned before adoption. No OPA dependency is added by this change.

## Security note

This interface is an authorization decision boundary, not a sandbox. Tool implementations still run with host-process permissions. Sensitive tools require independent authentication, least-privilege capabilities, input validation, and process isolation.
