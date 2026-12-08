# Architecture

## Design goals

- Keep model planning separate from action execution.
- Make tool access explicit and reviewable.
- Default to a human approval boundary.
- Keep the core independent of model vendors and network services.
- Make execution outcomes observable through structured events.

## Components

### ToolRegistry
Stores named tool implementations and exposes a metadata-only listing. Duplicate names are rejected.

### PolicyEngine
Evaluates each tool against explicit deny rules, restricted-mode allowlists, and approval requirements. Approval is bound to the exact task ID and tool name.

### AgentRuntime
Executes a bounded sequence in order. It emits lifecycle events, stops for approval, captures tool failures, and returns a structured result.

## Execution lifecycle

```text
Task received
    |
Resolve tool
    |
Evaluate policy
    |---- deny ----> stop with policy error
    |---- confirm -> return awaiting_approval (no tool execution)
    |
Execute tool
    |---- failure -> return failed result
    |
Next step / completed
```

## Trust model and limitations

The planner's output is untrusted input. The runtime currently validates task shape and policy, but does not yet validate tool input against JSON Schema. A registered tool is trusted code and runs inside the host process. The runtime is not a security sandbox.

Human approval must be delivered by a trusted application layer; a caller-controlled JavaScript object is not an authentication mechanism. Production integrations must authenticate approvers and persist approval decisions outside this library.
