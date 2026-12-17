# MA Core — slimming and architecture audit

Audit scope: the two GitHub repositories currently available to the connected GitHub integration:
- `vippr90/ma-ai-agent-runtime`, branch `ma-cloud-dispatcher-design`
- `vippr90/ma-ai-skill-registry`, default branch `main`

This does not include local-only projects or disconnected storage repositories.

## Simplifications applied in this branch

1. Consolidated three copies of canonical JSON serialization into `src/json.js`. The same shared helper now serves approval-input hashing, durable queue idempotency comparison, and legacy API request comparison. SHA-256 hex encoding is shared as well.
2. Removed the duplicate Agent Runtime Tests workflow. The remaining CI workflow tests Node.js 20, 22 and 24 and runs the D1 migration validator.
3. Removed the misleading `test:coverage` alias from Skill Registry. It only ran `node --test`; it did not collect coverage.
4. Removed the old manual Cloudflare deployment workflow from this branch. It deployed `cloud/worker` and applied the legacy `cloud/worker/schema.sql`, while the current Workforce code lives under `workers/ma-cloud-workspace` and uses migrations 0002–0005. A replacement deployment path must wait for schema and billing gates.
5. Made Workforce task submission storage-only: it no longer constructs three AI specialists or requires a provider key just to enqueue. The specialists are initialized only by the scheduled processing path.
6. Reduced scheduled recovery overhead: the scheduled batch performs one expired-lease sweep, then its three runners claim work without each repeating the same two D1 updates. Standalone runners keep recovery enabled by default.

## Components intentionally retained

- `InMemoryAgentStore` and `InMemoryTaskQueue`: lightweight volatile adapters for unit tests and same-process use.
- `D1AgentStore` and `D1TaskQueue`: durable adapters for Cloudflare D1. They are not duplicate implementations; they provide different persistence guarantees.
- `AgentRuntime` and `AgentWorkforce`: policy-governed tool execution and specialist delegation are separate responsibilities.
- `cloud/worker`: retained as the earlier dashboard/API implementation. It may be serving an existing deployment; do not delete or overwrite it without verifying live dependencies.
- `ma-ai-skill-registry`: retained as the separate trust/integrity boundary for installable skills.

## Remaining structural issues

1. Two Worker source trees still exist. The legacy dashboard Worker and the newer Workforce Worker need a deliberate integration design before deployment; they must not be treated as interchangeable.
2. The newer Workforce Worker lacks a verified Wrangler deployment configuration and a validated production D1 schema.
3. The workforce queue has no archive/retention policy. Do not auto-delete task or audit data. Add a read-only storage report before deciding retention.
4. Model-provider free eligibility is not verified. The adapter is code only; no live key or model entitlement is assumed.
5. Local SQLite checks do not replace remote D1 concurrency, restart, backup and restore tests.
6. Skill Registry is currently Node.js filesystem-based (`node:fs`, `node:path`, `node:crypto`) and is not directly runnable inside a Cloudflare Worker. It also remains a separate repository rather than an integrated runtime module. A cloud object-storage adapter and an explicit runtime trust hand-off are still needed before claiming cloud-native skill installation.

## Safety invariants

Do not remove approval checks, independent result review, worker isolation, lease ownership, idempotency, bounded retries, input limits, or transactional D1 updates merely to reduce line count. These are functional safety controls, not accidental bloat.

No D1 migration, Cloudflare deployment, secret, cron trigger, paid service, or live data mutation was performed by this audit.
