# MA Multi-AI Workforce

The administrator-only `POST /api/team/dispatch` endpoint turns an objective into a durable four-phase team task using existing active D1 agents:

1. **Researcher** — gathers evidence and separates facts from assumptions.
2. **Analyst** — challenges the evidence, evaluates alternatives and identifies gaps.
3. **Worker** — produces the concrete deliverable or bounded implementation design.
4. **Supervisor** — independently reviews the prior outputs and synthesizes the result.

Each phase is assigned to a distinct active agent with the matching role. The task-step dependency graph enforces the phase order and makes prior outputs available to later phases. The existing Cloudflare scheduled handler claims queued orchestrated tasks and executes their steps. Provider calls remain routed through the existing MA-MIN configuration; this feature adds no provider, credential, paid API, service or secret.

## Automatic routing

Use the administrator-authenticated `POST /api/team/auto-dispatch` endpoint with the same JSON body as explicit dispatch. A deterministic, zero-inference classifier evaluates multi-step, engineering, decision, risk and deliverable signals:

- Bounded questions return `single_agent_recommended` without creating a task or consuming provider quota.
- Complex, multi-step or higher-impact objectives are queued through the same four-role team workflow.
- The response includes the routing score, matched reason categories and whether work was queued.

This classifier is intentionally conservative and transparent. It does not call an additional model, enable a provider, or incur extra inference cost. The explicit `POST /api/team/dispatch` endpoint remains available when the caller has already decided a team is required.

## Dispatch

Send an administrator-authenticated JSON request:

```json
{
  "title": "Improve MA Core collaboration",
  "objective": "Review the current multi-agent runtime and propose the safest next upgrade.",
  "description": "Keep the existing free-first and cloud-only constraints."
}
```

Optional `providers` and `minResponses` fields use the same validation as `POST /api/tasks`. If omitted, the existing configured provider network is used.

The response returns the queued task ID, assigned role/agent sequence, dependency map and structural verification result. Retrieve progress and outputs through the existing `GET /api/tasks/{taskId}` endpoint.

## Safety and limitations

- The endpoint is administrator-only and rejects dispatch if any required active specialist role is unavailable.
- Four distinct active agents are required: researcher, analyst, worker and supervisor.
- A structural verifier checks role order, distinct assignments and backward-only dependencies before writing the task.
- Every model call still uses existing provider credentials/configuration and existing per-agent daily quotas.
- Dispatch queues work; it does not claim that the task has already completed. The Cloudflare scheduled task runner performs execution.
- The supervisor is a separate agent role, but it is not a cryptographic or guaranteed independent truth oracle. Its output remains model-generated and must be evaluated against evidence and tests.
- The worker phase produces text deliverables unless a separately authorized tool is available. This endpoint does not grant repository write, deployment, shell or production mutation permissions.
- No paid provider is enabled by this feature.
