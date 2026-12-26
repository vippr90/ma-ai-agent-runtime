# MA Multi-AI Workforce

The administrator-only `POST /api/team/dispatch` and `POST /api/team/auto-dispatch` endpoints queue a durable six-step collaboration task using four existing active D1 agents:

1. **Researcher — evidence brief:** separates verified facts, assumptions, unknowns and evidence limits.
2. **Analyst — challenge round 1:** asks focused clarification questions and challenges consequential assumptions.
3. **Researcher — clarification reply:** answers each material question, labels evidence strength and corrects errors.
4. **Analyst — challenge round 2:** tests the replies and marks objections resolved, partly resolved or unresolved.
5. **Worker — execution/deliverable:** addresses unresolved objections and produces the bounded deliverable or implementation plan.
6. **Supervisor — adjudication:** reviews the complete exchange, resolves only evidence-supported disagreements and states remaining uncertainty.

The same researcher and analyst identities participate in both rounds; the four specialist identities remain distinct across roles. The dependency graph ensures every turn sees earlier outputs. The existing Cloudflare scheduled handler executes the six task steps sequentially and persists each result in the task-scoped team conversation ledger.

## Bounded collaboration and cost

- Exactly two challenge rounds are scheduled; no model can create an unbounded loop or add extra steps.
- Six model-step executions are the maximum for a team task. Existing per-agent daily quotas still apply; researcher and analyst each perform two turns.
- Every turn uses the existing MA-MIN provider configuration and existing task scheduler. No new provider, credential, paid API, service or secret is introduced.
- Bounded questions still route to a single agent without creating a team task or consuming provider quota.
- The routing classifier is deterministic and uses no model inference.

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

The response returns the queued task ID, six-step role/agent sequence, dependency map and structural verification result. Retrieve progress and outputs through `GET /api/tasks/{taskId}`; inspect the shared transcript through the admin-only `GET /api/tasks/{taskId}/messages`.

## Safety and limitations

- Dispatch is administrator-only and rejects the task if any of the four active specialist roles is unavailable.
- The structural verifier checks the exact six-step role order, one stable agent identity per role, four distinct specialist identities and backward-only dependencies.
- Every model call uses existing provider credentials/configuration and per-agent daily quotas.
- Dispatch queues work; it does not claim completion. The Cloudflare scheduled task runner performs execution.
- The supervisor is a distinct agent identity, not a cryptographic or guaranteed independent truth oracle. Its output remains model-generated and must be checked against evidence and tests.
- The worker phase produces text deliverables unless a separately authorized tool is available. This workflow does not grant repository write, deployment, shell or production mutation permissions.
- No paid provider is enabled by this feature.


## Adaptive bounded debate

The first Analyst turn is an adaptive gate. It must end with `MA_DEBATE_DECISION: CONTINUE` only when a material unresolved question could change the result or create a significant safety, correctness, or cost risk. Otherwise it ends with `MA_DEBATE_DECISION: PROCEED`. Only the exact explicit CONTINUE marker enables the optional Researcher clarification and Analyst review steps. Missing, malformed, or ambiguous decisions fail closed and mark those two queued steps as skipped; the Worker and Supervisor continue because the skipped steps are terminal completed records with no fabricated transcript messages. The maximum remains six durable steps and two distinct debate turns; there is no loop or dynamically expanding plan. This gate reduces unnecessary model calls but is not an independent truth guarantee.


## Workforce intelligence diagnostics

The admin-only `GET /api/team/intelligence/{taskId}` endpoint evaluates a completed or in-progress team task using its existing task-scoped conversation ledger and step records. It reports specialist contribution coverage, evidence/uncertainty/risk language signals, adaptive debate decision recognition, skipped optional debate steps, and failed/blocked steps.

This is deterministic structural coverage diagnostics, not a factual truth score, model-quality benchmark, source authenticity check, or independent AI judge. It does not call any model, add provider quota usage, create new tables, or expose transcript contents in the response. The endpoint is read-only and administrator-authenticated.


## Verified agent performance (Phase 1)

- `GET /api/team/performance` reports per-agent verified outcome counts and success rates.
- `POST /api/team/outcomes` records one administrator-verified outcome per agent per completed task.
- A record requires an evidence reference and is accepted only when the task is completed and the agent has a completed step in it.
- Outcomes are `success`, `partial`, or `failure`; evidence and notes are length-bounded.
- Fewer than five verified outcomes are marked as an insufficient sample.
- This phase does not autonomously judge truth, change assignments, disable agents, or call additional models. Adaptation requires a larger validated dataset and a separately reviewed policy.
