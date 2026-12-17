# MA Core cloud Worker architecture

## One Worker implementation

`workers/ma-cloud-workspace/index.js` is the canonical Worker entrypoint. The former
`cloud/worker/src/index.js` is now a compatibility re-export only; it contains no
independent request handling or scheduler logic. The existing Wrangler configuration
under `cloud/worker/wrangler.toml` points to the canonical entrypoint, while the
existing dashboard assets remain under `cloud/worker/public`.

This removes the duplicate Worker implementation without creating a second deployment.
The legacy `/api/tasks` and `/api/memory` routes retain the original D1 table contract
(`tasks`, `memory`, `events`). Workforce routes remain separate and gated by
`MA_WORKFORCE_ENABLED=true`; they require the Workforce migrations and model provider
secret, neither of which is activated by this change.

## Skill Registry in the cloud architecture

The canonical Skill Registry source remains in the separate
[ma-ai-skill-registry repository](https://github.com/vippr90/ma-ai-skill-registry).
Its cloud branch adds:
- a portable static evaluator with no Node filesystem dependency;
- an R2 bucket adapter with namespaced object keys;
- a cloud registry that stores immutable package files under SHA-256-addressed keys;
- a registry descriptor written last as the install commit marker;
- integrity verification, static evaluation, explicit trust, enable/disable and removal.

The intended cloud data path is:

1. The canonical MA Worker receives an authenticated Skill Registry request.
2. The Registry layer validates the manifest and package paths, scans text files, and computes the package digest.
3. Package objects are written to an existing object-storage binding; a catalogue descriptor is written last.
4. New Skills remain disabled. Explicit trust, digest equality, and static review are required before enabling.
5. Workforce tasks may select up to five Skill IDs. The Worker verifies each Skill is enabled, trusted, integrity-valid and not statically blocked before enqueueing; the runner repeats those checks immediately before use. Only the manifest entry text is loaded, with an 8 KiB per-Skill and 16 KiB combined context limit.
6. Skill text is passed to the model as a separate, lower-priority reference message. System instructions explicitly prohibit it from overriding system/task rules or requesting secrets and unauthorized actions. Skills are guidance, not executable code or registered tools.

The canonical Worker imports the cloud-safe package subpaths from the Skill Registry repository, pinned to immutable commit `50f34c709f9445851edafbd75a738ecedba9cf1c`. CI installs that exact revision before running Worker tests. The Workforce task API accepts an optional `skillIds` array (maximum five unique IDs); invalid, disabled, untrusted or modified Skills are rejected. The scheduled runner re-verifies them at execution time, so disabling a Skill after enqueue also blocks its use. The Worker exposes authenticated routes: `GET/POST /api/skills` and `POST /api/skills/{id}/enable|disable`. The routes require both `MA_SKILL_REGISTRY_ENABLED=true` and an existing R2 binding named `SKILLS`; otherwise they fail closed. The R2 binding is intentionally absent from Wrangler configuration until account eligibility and billing are verified.

## Deployment and billing gates

No R2 bucket binding is enabled in Wrangler. No bucket or other resource was created.
R2 account eligibility and billing are unverified, and the existing D1 schema discrepancy
remains unresolved. Do not deploy, bind a production bucket, or apply migrations until
those gates are cleared with an authorized read-only review and backup plan.

## Known limitation

R2 does not provide a transaction spanning package objects and the catalogue descriptor.
The descriptor-last approach prevents partially uploaded packages from appearing as
installed, but concurrent installs for the same Skill ID must be serialized by the caller.
A transactional catalogue (for example, an already-authorized database) is a future
hardening step; no automatic data deletion or retention policy is introduced here.


## Skill Capability Layer

The Agent Runtime now has a host-owned `SkillCapabilityPolicy`:
- Skill manifest capability labels are requests, not grants.
- A host-maintained mapping binds each capability label to exact registered tool names.
- A Skill must be explicitly enabled and trusted, carry a valid SHA-256 digest, and declare the matching capability label.
- The runtime invokes an asynchronous `authorizeTool` gate before a Skill-tagged step can execute. Missing, stale, untrusted, disabled, or unmapped Skills fail closed.
- The registry-backed authorizer reloads and re-verifies the Skill on each attempted tool call; it does not trust model-supplied capability metadata.
- Host-originated steps without a `skillId` retain existing behavior. Skill-originated steps must include their verified Skill identity.

This is a security foundation, not an activation of arbitrary Skill tools. No default capability-to-tool grants are configured. No Skill code is executed, no tool is dynamically registered, and no additional Cloudflare resource is required. Before production use, each proposed capability mapping must be reviewed against the actual registered tool, its input schema, side effects, data boundary and approval policy.


## Worker-scoped permissions, revocation and Skill isolation

Each specialist role has a separate host-owned capability boundary:
- `research`: `research.read`, `sources.verify`, `web.search`;
- `data`: `data.read`, `data.transform`;
- `clerk`: `text.format`, `task.organize`.

These are role capability ceilings, not automatic tool grants. A second host-owned map must bind a capability label to an exact registered tool name. The current map is intentionally empty because this repository has not yet registered the corresponding cloud-native tools; therefore no Skill can currently obtain a tool-execution grant. A Skill declaring capabilities outside its assigned Worker role is rejected before its text is passed into that Worker.

`createWorkerAgentRuntime` binds a runtime instance to one fixed Worker role and requires the registry-backed authorizer. Skill-tagged steps are checked against: persistent quarantine state, current registry enablement/trust/integrity, the role capability ceiling, and the exact host capability-to-tool mapping. Host-originated steps without a Skill identity continue through the ordinary AgentRuntime policy.

The isolation monitor records policy violations per Skill in D1 and counts them across Worker restarts in a rolling ten-minute window. Three policy violations quarantine that Skill; an integrity, digest, manifest-tampering or static-block signal quarantines immediately. Quarantine is persisted in D1 before attempting to disable the Skill descriptor in object storage. Persistent quarantine is checked before every Skill load/tool authorization, so a Worker restart does not silently restore trust. The authenticated API provides:
- `GET /api/skills/{id}/security` to inspect security status;
- `POST /api/skills/{id}/quarantine` to manually revoke use and quarantine a Skill.

A quarantined Skill remains unavailable until an explicit security review. The D1 store includes a deliberate `clearAfterReview(..., { reviewed: true })` primitive; no automatic restoration route is exposed. A manual disable is also available and remains distinct from quarantine.

Migration `0006_skill_security.sql` adds the persistent state and event tables. Local SQLite validation covers quarantine persistence and revocation. It has not been applied to remote D1. If the migration is absent in a deployed environment, Skill use fails closed rather than bypassing security state.
