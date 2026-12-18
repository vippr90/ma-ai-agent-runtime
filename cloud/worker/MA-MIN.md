# MA-MIN Cloudflare Worker integration

The `ma-cloud-workspace` Worker exposes an authenticated MA-MIN inference API. Provider endpoints are fixed in code (no caller-supplied URLs), and external provider API keys are read only from Worker secrets.

## Free-first multi-model providers

The Worker includes two native Cloudflare Workers AI providers through the `env.AI` binding. Neither requires an external API key:

| Provider ID | Model | Role |
| --- | --- | --- |
| `cloudflare-ai` | `@cf/zai-org/glm-4.7-flash` | Multilingual reasoning and synthesis |
| `cloudflare-ai-gemma` | `@cf/google/gemma-4-26b-a4b-it` | Independent second-model review |

Both models are listed by Cloudflare as available on Workers Free. The account's 10,000 Neurons/day free allocation is shared across Workers AI usage. When the Free allocation is exhausted, Cloudflare says further inference requests fail; this Worker does not upgrade the plan, use prepaid credits, or fall back to a paid provider.

If `MA_MIN_PROVIDER_CONFIG` is unset, both providers are enabled by default. To use only one, set the non-secret Worker variable to a JSON array with the selected provider:

```json
[
  { "id": "cloudflare-ai", "model": "@cf/zai-org/glm-4.7-flash", "enabled": true }
]
```

## Configure external providers (optional)

Set the non-secret Worker variable `MA_MIN_PROVIDER_CONFIG` to a JSON array. Example:

```json
[
  { "id": "openai", "model": "gpt-4.1-mini", "enabled": true },
  { "id": "gemini", "model": "gemini-2.5-flash", "enabled": true }
]
```

Supported external IDs and corresponding Worker secret names:

| ID | Endpoint | Secret |
| --- | --- | --- |
| openai | api.openai.com | OPENAI_API_KEY |
| groq | api.groq.com | GROQ_API_KEY |
| deepseek | api.deepseek.com | DEEPSEEK_API_KEY |
| mistral | api.mistral.ai | MISTRAL_API_KEY |
| cerebras | api.cerebras.ai | CEREBRAS_API_KEY |
| anthropic | api.anthropic.com | ANTHROPIC_API_KEY |
| gemini | generativelanguage.googleapis.com | GEMINI_API_KEY |

External provider inference may incur charges. Do not configure external credentials or send production requests until the account owner has approved the spend.

## API

All endpoints except `GET /api/health` require `Authorization: Bearer <MA_ADMIN_TOKEN>`.

- `GET /api/ai/providers` — lists configured provider IDs, model names and readiness (never returns secrets).
- `POST /api/ai/consult` — body: `{ "prompt": "...", "providers": ["cloudflare-ai", "cloudflare-ai-gemma"], "minResponses": 1 }`. Selected models run concurrently; partial success is returned when the quorum is met. Set `minResponses: 2` to require both models.
- `GET /api/ai/runs/<run-id>` — retrieves persisted run metadata and response payload.

D1 stores a SHA-256 hash of the prompt, run status, response counts and provider responses. It does not store the raw prompt. Treat returned model output as untrusted content.

## Operational limits

The Worker caps prompts at 10,000 characters, selected providers at seven, and model output at 1,024 tokens by default (configurable from 64 to 1,024 per request). The provider catalog uses fixed HTTPS endpoints to prevent arbitrary URL/SSRF access. Cloudflare AI calls use the native binding directly and do not require external API keys.


## MA Credential Manager

The admin-token-protected credential manager issues independent agent credentials. Tokens are generated with cryptographically secure randomness, stored only as SHA-256 hashes, shown once at creation, scoped, expiring, and revocable. Never put issued tokens in source control or logs.

Allowed scopes:
- `ai:consult` — call `POST /api/agent/ai/consult`.
- `ai:providers:read` — read `GET /api/ai/providers`.
- `tools:invoke` — discover and invoke role-approved Tool Gateway built-ins.
- `skills:run` — discover and execute role-approved declarative Skills.

Admin endpoints (require the existing `MA_ADMIN_TOKEN`):
- `POST /api/credentials` with `{ "name": "research-agent", "scopes": ["ai:consult"], "expiresInDays": 30 }`.
- `GET /api/credentials` — list metadata only; no token or hash is returned.
- `DELETE /api/credentials/<uuid>` — revoke immediately.

New agent tokens use the `ma_live_<uuid>.<secret>` format. The full token is returned only once. Expiration must be between 1 and 365 days (default 30). A credential with insufficient scope receives HTTP 403; expired, revoked or invalid credentials receive HTTP 401. Every creation and revocation writes an audit event. Agent credentials cannot access admin-only task, memory, run-history, or credential-management routes.

The existing `MA_ADMIN_TOKEN` remains the root administrative credential and is not replaced by agent tokens.

## MA Agent Registry & Permission Supervisor

Register every worker before issuing it a credential. Agent roles are policy templates, not model identities:

| Role | Default daily request cap | Granted scopes |
| --- | ---: | --- |
| supervisor | 100 | `ai:consult`, `ai:providers:read`, `tools:invoke`, `skills:run` |
| researcher | 60 | `ai:consult`, `ai:providers:read`, `tools:invoke`, `skills:run` |
| analyst | 40 | `ai:consult`, `tools:invoke`, `skills:run` |
| worker | 20 | `ai:consult`, `tools:invoke`, `skills:run` |

The administrator can set a per-agent daily request cap from 1 to 200. These are request-count limits, not exact Cloudflare Neurons accounting; all Workers AI models still share the account-level Free allocation.

Admin endpoints:
- `POST /api/agents` — body: `{ "name": "researcher-01", "role": "researcher", "dailyLimit": 60 }`.
- `GET /api/agents` — list agent identity, role, status, cap and granted scopes.
- `PATCH /api/agents/<uuid>` — body: `{ "status": "suspended", "reason": "..." }`; allowed states: active, suspended, revoked. Revocation is permanent and also revokes every credential for that agent.
- `POST /api/credentials` — now requires `agentId`; requested scopes must be a subset of that role's permissions. Example: `{ "agentId": "<registered-agent-uuid>", "scopes": ["ai:consult"], "expiresInDays": 30 }`.

A credential is accepted only while both the credential and its parent agent are active. Agent consult requests consume one daily request allowance atomically. Reaching the cap returns HTTP 429. Three scope-denied attempts within ten minutes trigger automatic suspension and an audit event. An administrator can reactivate a suspended agent; a revoked agent cannot be reactivated. Existing credentials without an agent association fail closed and must be reissued after registering the agent.

D1 migration: `cloud/worker/migrations/0002_agent_registry.sql`.

## MA Agent Supervisor & Task Orchestrator

The task orchestrator turns a bounded task plan into a durable sequence of Agent-owned steps. It reuses the Agent Registry, role policies, per-Agent daily request quotas, MA-MIN provider network and D1 storage.

Admin API:
- `POST /api/tasks` — create an orchestrated task. Body example:
  ```json
  {
    "title": "Investigate a technical topic",
    "description": "Compare evidence and produce a short recommendation.",
    "steps": [
      { "agentId": "<researcher-id>", "instruction": "Collect evidence and list uncertainties." },
      { "agentId": "<analyst-id>", "instruction": "Evaluate the evidence and identify gaps.", "dependsOn": [1] },
      { "agentId": "<supervisor-id>", "instruction": "Synthesize the findings into a final report.", "dependsOn": [1, 2] }
    ],
    "minResponses": 1
  }
  ```
- `GET /api/tasks/<task-id>` — inspect task state, steps, outputs and error codes.
- `POST /api/tasks/<task-id>/run` — claim and execute the queued plan immediately.
- `GET /api/tasks` — list recent tasks.

Plans are limited to 1–5 steps. Dependencies may refer only to earlier step numbers, preventing cycles. Each step must reference an active registered Agent. Steps execute in order; dependency outputs are passed to downstream steps. Every step consumes one request from its assigned Agent's daily quota and uses the Agent role's system policy. Only configured providers are used; no caller-supplied endpoint or URL is accepted.

The existing 15-minute Worker schedule also claims one queued orchestrated task per tick. Interactive execution is available through the `/run` endpoint. A five-minute lease allows recovery if a Worker invocation is interrupted; an expired running task may be claimed again. Task and step state, outputs, errors, and audit events persist in D1.

A task is marked completed only if all steps complete; otherwise it is failed and downstream dependent steps are marked blocked. Model outputs are untrusted data, not executable instructions. The orchestrator does not grant Agents arbitrary tool, browser, shell, or external-account access.


## MA Agent Tool Gateway (initial safe tool set)

Agent credentials may be issued the additional `tools:invoke` scope. The scope is included in the role's default allowed scopes; older credentials must be explicitly reissued with the scope by an administrator.

- `GET /api/agent/tools` — returns the allowlisted tools visible to the authenticated Agent role.
- `POST /api/agent/tools/run` — body: `{ "tool": "system.time", "input": {} }` or `{ "tool": "memory.search", "input": { "query": "keyword" } }`.

Initial built-ins:
- `system.time` — current UTC timestamp; all four roles.
- `memory.search` — read-only keyword search, at most 10 results; Supervisor, Researcher and Analyst only.

Security properties:
- No arbitrary shell, filesystem, network, browser, SQL, or caller-supplied URL execution.
- Unknown tools, unknown roles, extra input fields and invalid input are rejected (fail closed).
- Role authorization is checked on every invocation; tool use consumes the Agent's existing daily quota.
- Tool invocations and denied role access are written to the audit event stream.
- Memory search uses a parameterized query and bounded result count. It cannot write or delete memory.

This is the first gateway slice, not a general-purpose plugin executor. Additional tools and skills must be registered individually with explicit schemas, role grants, resource limits and tests before they are exposed.


## MA Agent Skill Runtime

Skills are versioned, declarative workflows. They do not download or execute arbitrary source code. Every step resolves to an existing Tool Gateway allowlist entry and is re-authorized for the calling Agent role at execution time.

Credential scope:
- `skills:run` — discover and execute the role-approved skill catalog.

Endpoints:
- `GET /api/agent/skills` — list skills available to the authenticated Agent role.
- `POST /api/agent/skills/run` — body: `{ "skill": "memory.recall", "input": { "query": "MA Core" } }`.

Initial built-in skills (version 1.0.0):
| Skill | Roles | Steps | Purpose |
| --- | --- | ---: | --- |
| `memory.recall` | supervisor, researcher, analyst | 1 | Bounded read-only memory search |
| `system.clock-check` | all roles | 1 | Current UTC timestamp |
| `context.snapshot` | supervisor, researcher, analyst | 2 | Memory lookup plus timestamp |

Runtime controls:
- Skill inputs are strict schemas; unknown fields and invalid values are rejected.
- Each skill is limited to the statically declared plan (maximum 2 steps in the initial catalog).
- Every underlying tool step is validated again by Tool Gateway and consumes the Agent's existing daily quota.
- Memory results are read-only, limited to 10 entries, and each content field is truncated to 2,000 characters.
- Skill completion and tool invocations are written to the audit event stream.
- There is no dynamic code loading, shell execution, filesystem access, arbitrary HTTP, or arbitrary SQL.
- Skill versions are immutable in the runtime catalog; publishing a changed workflow requires an explicit source change, review and deployment.

The initial runtime is a safe declarative execution slice, not yet a general plugin/third-party skill installer. Future extensions must include admin approval, signed provenance, version pinning, dependency review, and isolated execution before untrusted code is considered.


## MA Skill Governance & Registry

Migration: `0004_skill_governance.sql`.

- Every submitted manifest is metadata-only and starts in `pending`; provenance must be a GitHub repository URL and a declared SPDX-like license identifier.
- The accepted manifest schema is intentionally small: identity/version, title/description, roles, provenance, license, and up to five declarative steps.
- Steps are restricted to the existing read-only `system.time` and `memory.search` tools. No shell, arbitrary URL fetch, filesystem, dynamic JavaScript, package install, or executable payload is accepted.
- Registry reviewers can inspect the registry. Only the administrator can approve, quarantine, suspend, or revoke an entry through the review endpoint. Revoked entries cannot be re-approved.
- Built-in skills are seeded as approved with SHA-256 fingerprints. At listing and execution time the Worker recomputes the code-pinned built-in manifest hash and requires an exact match with the approved registry row. Missing, non-approved, or changed manifests fail closed.
- Community submissions are not dynamically executable, even after approval. They remain metadata records until a separately reviewed static implementation is added to the codebase and covered by tests.

Endpoints (administrator or Supervisor for read/submission; administrator only for review):
- `GET /api/skills/registry`
- `POST /api/skills/registry` — submit a manifest; response status is `pending`.
- `POST /api/skills/registry/{skillId}/{version}/review` — body `{"status":"approved|quarantined|suspended|revoked","reason":"..." }`.

This is a governance gate, not an untrusted-code sandbox. Never install or execute community Skill code as part of discovery or review.


## Task lease fencing and checkpoint recovery

Migration: `0005_task_lease_fencing.sql`.

- Each orchestrator claim receives a fresh, unguessable lease token stored on the parent task.
- The lease is renewed before each step, so long multi-step tasks do not rely on a single fixed five-minute lease.
- Every step state/output write is conditional on the parent task still holding that exact token. If a lease expires and another invocation reclaims the task, the older invocation is fenced from overwriting the newer execution's checkpoint.
- Completed steps remain persisted and are skipped on recovery; a step left in `running` by a crashed invocation is eligible for retry under the newly claimed lease.
- Final task status is committed only by the current lease owner. A stale invocation returns `lease_lost` and cannot finalize the task.
- This provides at-least-once execution for an interrupted in-flight AI call: an AI request may be repeated if the process crashes after the provider responds but before its output is committed. External side effects must therefore remain idempotent or require a separate approval gate.


## MA PhoneBridge Cloud integration (ADB-free)

The MA Core Worker now exposes an administrator-only proxy to the dedicated MA-PhoneBridge Cloud Worker. It uses a fixed upstream URL and the Worker secret `MA_PHONE_BRIDGE_ADMIN_TOKEN`; no caller-supplied URL or phone credential is accepted.

- `GET /api/phone-bridge/health` — public-service health through the MA Core Worker; admin authentication is still required by the MA Core API.
- `GET /api/phone-bridge/devices` — administrator-only device inventory.
- `POST /api/phone-bridge/commands` — administrator-only command request; the PhoneBridge Worker always stores it as `awaiting_approval`.
- MA Core Agent credentials cannot access these routes.
- The PhoneBridge Worker has a separate `MA_PHONE_BRIDGE_APPROVAL_TOKEN` used only by the human review page at `/approval`. MA Core cannot approve its own commands.
- No ADB, USB debugging, Wireless Debugging, PC relay, or inbound phone connection is used.

The MA Core proxy is staged on the PhoneBridge feature branch and must pass CI before deployment. Physical-device enrollment and end-to-end command validation remain separate acceptance gates.
