# MA Cloud Workspace

A PC-independent cloud workspace foundation for MA Digital Lifeform / MA Core.

## Current source layout

- `cloud/worker` is the earlier dashboard/API Worker. Its schema and routes are legacy and do not include the current D1 Workforce schema.
- `workers/ma-cloud-workspace` contains the newer Workforce API and scheduled runner. It is the intended future execution entry point, but it does not yet have a verified deployment configuration.
- `src/` contains the shared runtime, policy, specialist, storage and queue modules.

These two Worker directories are not interchangeable. The previous deployment workflow targeted `cloud/worker`, not the newer Workforce Worker, and also applied the legacy `schema.sql`. That deployment workflow has been removed from this branch until a single deployment path can be rebuilt against the reconciled schema.

## Deployment status: blocked

**Do not deploy or apply schemas to the connected Cloudflare account yet.**

Blocking conditions:
1. The live D1 database schema has a known discrepancy with the historical migration chain.
2. Workforce migration 0005 has only been validated with local SQLite fixtures; it has not been applied to a disposable remote D1 database.
3. The account's actual free-tier and billing eligibility have not been verified.
4. The newer Workforce Worker has not passed remote concurrency, restart, backup and restore tests.

No account entitlement or free-tier access is assumed. Do not attach a payment method, enable a paid plan, or create billable resources.

## Safe validation

Run the repository test suite and migration fixture locally:

```sh
npm test
python scripts/validate-d1-migrations.py
```

The SQLite migration checks are compatibility tests, not proof of remote D1 behavior.

## Legacy API

The earlier Worker exposes:
- `GET /api/health` — public health check.
- `GET /api/tasks` and `POST /api/tasks` — legacy task records.
- `GET /api/memory` and `POST /api/memory` — legacy memory records.

The newer Workforce API is documented in `docs/agent-workforce.md`. Its feature flag remains disabled by default. A scheduled handler in source code does not mean a live cron trigger exists.

## Security

- Keep admin and model-provider credentials in runtime secrets only.
- Never store provider/API credentials in D1 memory or task payloads.
- The Agent Runtime is not an operating-system sandbox.
- Sensitive tools must remain behind explicit policy and approval checks.
- No cloud deployment, migration, secret update, feature-flag change or paid service is authorized by this repository.


## Canonical Worker source

There is one Worker implementation: `workers/ma-cloud-workspace/index.js`.
The legacy `cloud/worker/src/index.js` path is a compatibility re-export, and the
existing Wrangler configuration points to the canonical source. Dashboard assets
remain in `cloud/worker/public`. This avoids maintaining two API and scheduler copies.

The cloud Skill Registry library is being developed in the separate
`vippr90/ma-ai-skill-registry` repository. It now has a portable static evaluator,
an R2 storage adapter, and digest-addressed package storage. It is not yet bundled
into this Worker because there is no reproducible shared package dependency. No R2
binding is configured or provisioned; verify eligibility and billing before any
future binding or deployment.


### Cloud Skill Registry API

The canonical Worker now includes authenticated Skill Registry routes:
- `GET /api/skills` — list installed Skills.
- `POST /api/skills` — validate and install a package supplied as a manifest plus path-to-content files.
- `POST /api/skills/{id}/enable` — enable only with explicit trust, matching digest and accepted review findings.
- `POST /api/skills/{id}/disable` — disable an installed Skill.

All routes are fail-closed unless `MA_SKILL_REGISTRY_ENABLED=true` and an existing R2 bucket is bound as `SKILLS`. Neither setting is activated by this change. The runtime imports the cloud-safe package subpaths pinned to an immutable Git commit; CI installs that exact revision before tests. No R2 binding or resource is created.
