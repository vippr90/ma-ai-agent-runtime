# Architecture

## Design goals

- Keep model planning separate from action execution.
- Make tool access explicit and reviewable.
- Default to a human approval boundary.
- Keep the core independent of model vendors and network services.
- Make execution outcomes observable through structured events.
- Resume paused tasks without replaying completed side effects.

## Components

### ToolRegistry
Stores named tool implementations and exposes a metadata-only listing. Duplicate names are rejected.

### PolicyEngine
Evaluates each tool against explicit deny rules, restricted-mode allowlists, and approval requirements. Approval is bound to the exact task ID and tool name.

### AgentRuntime
Executes a bounded sequence in order. It emits lifecycle events, stops for approval, captures tool failures, and returns a structured result. Pending tasks are retained in memory and can resume at the exact blocked step or be cancelled.

## Execution lifecycle

```text
Task received
    |
Resolve tool
    |
Evaluate policy
    |---- deny ----> stop with policy error
    |---- confirm -> persist in-memory cursor; return awaiting_approval
    |
Execute tool once
    |
Advance cursor; consume approval
    |
Next step / completed
```

## Trust model and limitations

The planner's output is untrusted input. The runtime currently validates task shape and policy, but does not yet validate tool input against JSON Schema. A registered tool is trusted code and runs inside the host process. The runtime is not a security sandbox.

Without a configured store, pending task state and audit records are in memory only. With the optional `JsonFileTaskStore`, snapshots survive process restarts. Human approval must still be delivered by a trusted application layer; a caller-controlled JavaScript object is not an authentication mechanism. Production integrations must authenticate approvers. The built-in file store is single-process and is not an encrypted or tamper-proof audit database.


## Durable task state (optional adapter)

Pass a store implementing `load(taskId)`, `save(state)`, and `remove(taskId)` to `AgentRuntime`. The built-in `JsonFileTaskStore` writes versioned JSON snapshots through a temporary file and atomic rename. It is intended for a single process and a local filesystem. It detects accidental corruption with SHA-256 checksums but does not provide authenticated integrity, encryption, multi-writer coordination, or append-only audit guarantees.

The runtime persists the execution boundary before invoking a tool. If it restarts while a task is marked `executionState: "executing"`, recovery changes the task to `interrupted` and refuses automatic replay. A rejected tool call is also treated as an uncertain outcome: network failures and thrown errors do not prove that an external side effect did not occur. Operators must reconcile the side effect before any retry. For stronger delivery semantics, individual tools should accept idempotency keys or participate in an external transaction.

Pending approval state survives restart. The application must still authenticate the approver and bind approval to the same task ID and tool name; persistence does not turn an untrusted approval object into identity proof.
