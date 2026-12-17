# MA Core — slimming and architecture audit

Audit scope: the two GitHub repositories currently available to the connected GitHub integration:
- `vippr90/ma-ai-agent-runtime`, branch `ma-cloud-dispatcher-design`
- `vippr90/ma-ai-skill-registry`, immutable dependency revision `50f34c709f9445851edafbd75a738ecedba9cf1c`

This does not include local-only projects, disconnected storage repositories, or live Cloudflare resources.

## Architecture now consolidated

1. `workers/ma-cloud-workspace/index.js` is the only Worker implementation.
2. `cloud/worker/src/index.js` is a compatibility re-export; it contains no request handling or scheduler implementation.
3. `cloud/worker/wrangler.toml` points at the canonical Worker while retaining the existing dashboard assets. This is one deployment configuration, not two independent Workers.
4. Existing `/api/tasks` and `/api/memory` routes retain their legacy D1 table contract (`tasks`, `memory`, `events`). Workforce endpoints remain separately feature-flagged and migration-gated.
5. The old manual deployment workflow was removed from this branch because it applied the legacy schema and targeted the wrong entrypoint.

## Skill Registry cloud integration

The Worker consumes cloud-safe package entrypoints from the separate Skill Registry repository, pinned to immutable commit `d20816ad3d0790ce8b7b7be3905b63f166fd6e8e`.

Implemented:
- portable static evaluation without Node filesystem dependencies in the cloud path;
- R2 adapter with a dedicated key namespace and paginated listing;
- immutable package objects addressed by SHA-256 digest;
- descriptor written last as the install commit marker;
- manifest and package-path validation, per-file and total-size limits;
- integrity verification, static evaluation, explicit trust, enable/disable and removal;
- authenticated Worker endpoints: `GET/POST /api/skills` and `POST /api/skills/{id}/enable|disable`;
- fail-closed feature flag and missing-bucket behavior;
- tests using an in-memory bucket implementation, without creating a real R2 bucket;
- runtime loader that reads only explicitly enabled/trusted Skills, rechecks package integrity and manifest consistency, re-runs static evaluation, and enforces entry-size limits;
- Workforce task selection through up to five unique `skillIds`, validated before enqueue and revalidated before execution;
- Skill entry text delivered to the model only as subordinate reference context, with explicit system-level precedence and size limits;
- host-owned Skill capability policy maps declared labels to exact tool names; each Skill-tagged runtime step requires a separate registry-backed authorization check;
- no default capability grants are configured, and ordinary host-originated tool calls retain their existing behavior.

Security boundary:
- New Skills are disabled by default.
- Enabling requires explicit trust, a reviewed expected digest, successful integrity verification, and passing static-evaluation policy.
- The Registry stores and evaluates Skill content; it does not execute arbitrary Skill code.
- Skills currently provide reviewed instruction/reference text only. They are not executable code and are not dynamically registered as tools. Future executable capabilities require a separately designed allowlist and isolated execution boundary.

## Simplifications applied

1. Consolidated three copies of canonical JSON serialization and SHA-256 formatting into `src/json.js`.
2. Removed the duplicate Agent Runtime Tests workflow; the remaining CI matrix tests Node.js 20, 22 and 24 and runs the D1 migration validator.
3. Removed the misleading Skill Registry `test:coverage` alias because it did not collect coverage.
4. Made Workforce enqueue storage-only; it no longer initializes AI specialists or requires a provider key merely to queue work.
5. Reduced scheduled recovery overhead to one expired-lease sweep per batch rather than repeating it for each runner.
6. Kept the legacy Worker entrypoint as a one-line re-export rather than maintaining a second implementation.

## Components intentionally retained

- In-memory and D1 stores/queues provide different persistence guarantees; neither is a duplicate of the other.
- AgentRuntime and AgentWorkforce retain separate policy-execution and delegation responsibilities.
- Dashboard assets remain in `cloud/worker/public`.
- The filesystem Skill Registry adapter remains useful for local Node.js workflows; the cloud path uses the storage abstraction and R2 adapter.

## Remaining gates and limitations

1. R2 eligibility and billing are unverified. The Wrangler R2 binding is intentionally absent; no bucket was created.
2. The production D1 schema discrepancy remains unresolved. No remote migration or deployment is permitted until schema reconciliation, backup/restore and restart/concurrency checks are complete.
3. Workforce remains disabled unless explicitly configured; model-provider entitlement and secret availability are not verified.
4. The Skill Registry's R2 descriptor update is not a multi-object transaction. Descriptor-last prevents partially uploaded packages from appearing installed, but concurrent installs for the same Skill ID must be serialized. A transactional catalogue is a future hardening option.
5. Skill-to-Workforce instruction handoff is implemented, but arbitrary Skill code execution and dynamic tool registration are intentionally unsupported. A future capability system must define a narrow allowlist and isolated execution boundary.
6. The queue has no archive/retention policy. Do not auto-delete tasks or audit records; produce a read-only footprint report first.
7. No real-world performance benchmark has been run. Structural reductions are verified, but no measured speedup is claimed.

## Safety invariants

Do not remove approval checks, independent result review, worker isolation, lease ownership, idempotency, bounded retries, input limits, integrity checks, explicit trust, or transactional D1 updates merely to reduce line count.

No Cloudflare deployment, D1 migration, R2 bucket creation, secret, feature-flag activation, paid service, or live data mutation was performed.


### Worker permission and Skill isolation hardening
- Added role-specific capability ceilings for research, data and clerk specialists; host tool mappings remain empty until actual tools are registered and reviewed, so there are no accidental grants.
- Added a role-bound AgentRuntime factory that always supplies the Worker role and registry-backed authorization callback.
- Added a rolling violation monitor: three policy violations in ten minutes quarantine a Skill; integrity/digest/manifest tampering signals quarantine immediately.
- Added D1-persisted quarantine/revocation state and security event trail. Quarantine is committed before attempting to disable the object-storage descriptor; a restart checks the persisted deny state.
- Added authenticated quarantine and security-status endpoints; restoring a quarantined Skill requires an explicit review primitive and is not automatic.
- Added migration 0006 and local SQLite validation. Remote D1 remains untouched and must be migrated only after existing schema/billing/backup gates pass.
