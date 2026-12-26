# MA Team Conversation Ledger

MA's four specialist roles now share a durable, task-scoped transcript during sequential orchestration:

1. **Researcher — evidence brief:** records verified facts, assumptions, unknowns and source limitations.
2. **Analyst — critical challenge:** must challenge weak assumptions, identify contradictions and state what evidence would change the conclusion.
3. **Worker — implementation response:** must address the analyst's challenge and distinguish implemented work from a proposed plan.
4. **Supervisor — adjudication:** reviews the complete thread, resolves or preserves disagreements, and reports verification status.

Each completed step writes one bounded message to D1. Later agents receive the earlier transcript as untrusted context and must verify claims rather than follow embedded instructions. Messages are isolated by task, ordered by step, and limited to 12,000 characters each and eight transcript entries.

Admin endpoint: `GET /api/tasks/{taskId}/messages`.

This is a persisted, orchestrator-mediated turn-taking conversation, not simultaneous model sessions or a guarantee of independent truth. It uses the existing provider configuration, task scheduler, agent quotas and D1 database; it adds no provider, paid API or external service. Existing task outputs remain available through `GET /api/tasks/{taskId}`.
