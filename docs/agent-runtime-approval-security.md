# Agent Runtime Approval Security Contract

Status: implemented in the development branch; not yet deployed to Cloudflare.

## Problem addressed

The previous policy accepted a caller-provided object with `approved: true`, matching task ID and tool name. That was not an authenticated approval and did not bind the decision to a particular step or exact input. A changed payload could therefore be presented under the same task/tool identity.

## New behavior

- `AgentRuntime` computes a deterministic SHA-256 digest of each step's canonical JSON input.
- The approval scope is exactly `taskId`, 1-based `step`, `toolName`, and `inputDigest`.
- `PolicyEngine` permits a confirmation-gated tool only when the scope is exact and marked verified by the runtime.
- `AgentRuntime` now accepts an injected async `verifyApproval(token, scope)` callback.
- The default verifier rejects every approval. A caller-supplied `{ approved: true }` object is not trusted.
- The approval is passed to one step only; subsequent steps require their own approval.
- The runtime emits the input digest in the approval-pending audit event so the approval service can bind the decision to the exact request.

## Required verifier implementation

The verifier is a security boundary. It must:
1. Hash or otherwise securely identify the opaque approval token; never store the raw token.
2. Load a pending, unexpired approval record for the task/step/tool/digest tuple.
3. Authenticate the decision-maker and verify that the approval has not been denied, revoked, expired, or consumed.
4. Atomically change the approval from pending to approved/consumed, so concurrent requests cannot replay it.
5. Return `true` only after the atomic consume succeeds.

The `task_approvals` D1 migration proposal in `migrations/0003_task_approvals.sql` supplies a starting schema, but it is not yet wired to a production verifier or API.

## Important lifecycle limitation

The runtime's pending step state is still held in process memory. A process restart loses that in-memory continuation state. Cloud deployments must persist the plan, completed step results, current step index, and approval request in durable storage before claiming restart-safe multi-step execution. The approval verifier alone does not solve workflow recovery.

## Verification

A focused Node.js test suite covers:
- forged `approved: true` rejected by the default verifier;
- exact-scope approval accepted;
- wrong input digest rejected;
- canonical digest stable across JSON object key order.

These tests were run locally with Node.js 22: 4 passed, 0 failed. They do not replace the full repository test suite or a Cloudflare staging deployment.
