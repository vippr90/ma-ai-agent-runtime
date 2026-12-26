# MA Core Open-Source Integration Audit

**Audit date:** 2026-12-18  
**Scope:** `vippr90/ma-ai-agent-runtime` and `vippr90/ma-ai-skill-registry`  
**Decision status:** Architecture recommendation; no third-party runtime dependency is added by this document.

## Executive decision

**Do not replace the MA Agent Runtime with Temporal, Conductor, or Hatchet at this stage. Do not add OPA as a mandatory service yet.**

Keep MA's provider-neutral, zero-runtime-dependency execution core. Adopt mature OSS selectively behind replaceable adapters after a measured compatibility test. The immediate engineering priority is to finish and validate MA's own durable-task and reconciliation path, then define a stable policy-provider boundary before testing an external policy engine.

This is a deliberate *no-integration* decision, not a rejection of the projects. Introducing a second orchestrator now would duplicate task lifecycle, retries, persistence, and recovery responsibilities before MA has a stable adapter contract.

## What exists in MA today

### Agent Runtime

The inspected default-branch package metadata identifies Node.js >=20, MIT licensing, and zero runtime dependencies. The README describes a provider-neutral tool runtime with policy modes, approval gates, bounded steps, lifecycle events, and in-memory pause/resume.

The current default-branch architecture documentation explicitly identifies important production gaps: task and audit state are in-memory, there is no JSON Schema validation for tool inputs, and the runtime is not a sandbox.

A separate development line, `feat/durable-task-state`, contains a JSON-file task store and runtime recovery logic. The store uses same-directory temporary writes plus rename and a SHA-256 checksum, and explicitly documents that it is single-process rather than a multi-process database or tamper-proof audit log. The branch also introduces an uncertain-execution state so a possibly completed external side effect is not automatically replayed.

PR #9 (`feat/runtime: add explicit interrupted-task reconciliation`) is a draft proposal on that development line. At the time of this audit, the GitHub Actions workflow-run lookup for its head commit returned no runs. Therefore its tests and CI are **not verified** by this audit.

### Skill Registry

The inspected default branch is a Node.js >=20, MIT-licensed, zero-runtime-dependency package. It validates Skill manifests, calculates integrity digests, performs heuristic static evaluation, and requires explicit trust plus a reviewed digest before enabling a Skill.

The registry's own security model correctly warns that a digest is not proof of publisher identity or safety, static analysis can miss threats, and the registry is not a sandbox or a permission-enforcement boundary.

## OSS candidate assessment

| Candidate | What it is good at | Cost/complexity to MA | Decision |
|---|---|---|---|
| [Temporal](https://github.com/temporalio/temporal) | Durable workflow execution with persisted event history and recovery after process/service failures | Requires a Temporal Service, database, and separately operated Worker processes; a substantial new control plane | **Defer.** Re-evaluate when MA needs multi-worker, long-running distributed workflows and has operational capacity. |
| [Conductor OSS](https://github.com/conductor-oss/conductor) | Durable workflow/agent orchestration, versioned workflows, retries, human waits, polyglot workers | Separate server deployment; current project quickstart requires Java 25+ and Node.js; storage/event backends add operational choices | **Best candidate for a future external orchestration pilot**, but not a dependency of the core runtime. |
| [Hatchet](https://github.com/hatchet-dev/hatchet) | Background jobs, scheduling, task orchestration, worker coordination | Self-hosted control plane includes API, engine, PostgreSQL, dashboard; RabbitMQ is optional | **Defer.** Revisit if MA's main bottleneck becomes distributed job scheduling/worker coordination rather than agent policy. |
| [Open Policy Agent (OPA)](https://github.com/open-policy-agent/opa) | General-purpose policy-as-code using Rego; supports REST and WebAssembly evaluation | REST mode means operating a separate daemon/service; Wasm mode needs a compatible evaluator and policy lifecycle integration | **Prototype later as an optional policy provider**, not a mandatory dependency. |
| [Cedar](https://github.com/cedar-policy) | Purpose-built authorization policy language and evaluator | Requires mapping MA's tool/worker capability model into Cedar entities and requests | **Keep as a comparison candidate** for authorization semantics; no integration yet. |
| [BullMQ](https://github.com/taskforcesh/bullmq) | Redis-backed job queue, retries, delays, scheduling, worker distribution | Adds Redis and queue semantics; it is not a complete replacement for agent policy or durable workflow semantics | **Use only if queue throughput/scheduling becomes a demonstrated need.** |

### Why OPA is not wired in immediately

MA's current `PolicyEngine.evaluate()` is synchronous and returns a small local decision. OPA's documented integration choices are REST, Go embedding, or WebAssembly. A remote REST decision changes the failure model and likely requires asynchronous policy evaluation, timeouts, fail-closed behavior, policy-version tracking, and a clear offline mode. A Wasm integration avoids a mandatory remote service but still requires a tested Wasm runtime and a policy bundle lifecycle.

The correct next step is to define a stable policy-provider contract and test an optional OPA-Wasm adapter in isolation. Do not silently make a network service part of every tool call.

## Recommended target architecture

Keep these responsibilities separate:

1. **MA Agent Runtime:** task state machine, bounded execution, approval boundary, cancellation, reconciliation, and audit event contract.
2. **Policy provider interface:** local MA policy remains the default; optional policy providers (OPA/Cedar) return a normalized decision with reason and policy version.
3. **Task-store interface:** JSON file store remains a single-process development adapter; later adapters can target SQLite/PostgreSQL or a cloud-native durable store without changing the runtime state machine.
4. **Worker adapter:** workers execute registered tools with explicit capability grants. Orchestration products may be connected outside the core through an adapter, never imported into the core package.
5. **Skill Registry:** continues to validate and catalogue Skills. Enabling a Skill must not imply permission to execute it; runtime authorization and process isolation remain separate controls.

No adapter may turn a manifest declaration into an effective permission automatically. Unknown policy-provider errors must fail closed for protected actions.

## Integration gates

A candidate is eligible for an integration spike only when all applicable gates pass:

- **License/provenance:** verify the exact upstream repository, license file, release/tag, maintenance activity, and transitive dependency licenses.
- **Security:** review advisories, release notes, default network exposure, secrets handling, authentication, and privilege boundaries.
- **Portability:** demonstrate local development and at least one target cloud deployment without provider-specific assumptions.
- **Cost:** prove a zero-cost self-hosted path; no SaaS, paid API, paid managed database, or paid hosting is enabled by default.
- **Resource footprint:** record idle and loaded CPU, memory, storage, startup time, and operational services required.
- **Correctness:** test restart recovery, duplicate delivery, idempotency, cancellation, approval replay, timeout, worker loss, and uncertain external side effects.
- **Exit strategy:** data export and adapter removal must be possible without rewriting MA task definitions or Skills.

## Immediate implementation sequence

1. Complete the durable task/reconciliation branch and obtain actual CI results before treating it as a reliable baseline.
2. Add explicit tests for store corruption, interrupted writes, duplicate task IDs, concurrent writers, and recovery after restart. Do not describe the JSON file store as multi-process safe.
3. Define a versioned asynchronous policy-provider contract while retaining the local synchronous policy path for compatibility.
4. Build an isolated OPA-Wasm proof of compatibility only after choosing and auditing a maintained Wasm runtime. Compare it against Cedar using the same MA authorization test corpus.
5. Benchmark Conductor and Temporal only when MA has a concrete distributed workflow requirement that the runtime cannot meet economically.

## Non-goals and safety boundaries

- This audit does not authorize paid services or managed cloud plans.
- This audit does not authorize merging PRs, deploying services, granting new privileges, or enabling Skills.
- No orchestration platform is declared integrated or production-ready.
- No exactly-once side-effect guarantee is claimed. A durable state machine can detect uncertainty; external systems still need idempotency keys, status queries, or compensating actions.

## Upstream references

- Temporal concepts: https://docs.temporal.io/temporal
- Temporal production deployment: https://docs.temporal.io/production-deployment
- Conductor OSS: https://github.com/conductor-oss/conductor
- Hatchet self-hosting: https://docs.hatchet.run/self-hosting
- OPA documentation: https://www.openpolicyagent.org/docs
- OPA integration modes: https://www.openpolicyagent.org/docs/integration
- Cedar: https://github.com/cedar-policy
- BullMQ: https://docs.bullmq.io/guide/introduction
