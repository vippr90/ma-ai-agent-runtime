# MA Agent Workforce

## What is implemented

- Named specialists with separate roles and per-worker model/provider metadata.
- Separate worker profiles, task history, and bounded memory. One worker receives only its own memory and task record.
- Parallel delegation with global and per-worker concurrency limits.
- Mandatory independent result review: only an explicit `{ approved: true }` verdict produces `completed`. A rejection produces `rejected`; a missing or unavailable verdict produces `needs_review`.
- A zero-dependency Groq Chat Completions adapter. Each specialist can use a separately configured model.
- A bounded in-memory task queue with leases, retry counts, ownership checks, and expired-lease recovery.

## Configure specialist models

The Groq adapter uses native `fetch`; no additional runtime package is installed. Create one adapter per specialist so model selection is explicit:

```js
import {
  AgentWorkforce, D1AgentStore, D1TaskQueue, D1WorkforceRunner,
  createGroqChatAdapter, createJsonReviewAdapter
} from "./src/index.js";

const store = new D1AgentStore(env.MA_DB);
const apiKey = env.GROQ_API_KEY; // Cloudflare Worker secret; never commit it

const checkerAdapter = createGroqChatAdapter({ apiKey, model: "openai/gpt-oss-20b" });

const workforce = new AgentWorkforce({
  maxConcurrent: 3,
  store,
  reviewer: createJsonReviewAdapter({ execute: checkerAdapter, store, model: "openai/gpt-oss-20b" })
});

await workforce.register({
  name: "research",
  role: "Research and source synthesis",
  provider: "groq",
  model: "openai/gpt-oss-120b",
  execute: createGroqChatAdapter({ apiKey, model: "openai/gpt-oss-120b" })
});
await workforce.register({
  name: "data",
  role: "Data extraction and analysis",
  provider: "groq",
  model: "qwen/qwen3.8-27b",
  execute: createGroqChatAdapter({ apiKey, model: "qwen/qwen3.8-27b" })
});
await workforce.register({
  name: "clerk",
  role: "Task preparation, formatting and routine administration",
  provider: "groq",
  model: "openai/gpt-oss-20b",
  execute: createGroqChatAdapter({ apiKey, model: "openai/gpt-oss-20b" })
});

// Delegate multiple tasks at once:
const results = await workforce.delegateMany([
  { worker: "research", taskId: "research-001", task: { prompt: "..." } },
  { worker: "data", taskId: "data-001", task: { prompt: "..." } }
]);

// Durable D1 queue: enqueue only after worker profile registration.
const queue = new D1TaskQueue(env.MA_DB);
await queue.enqueue({ taskId: "job-001", worker: "research", task: { prompt: "..." } });

// Cloudflare scheduled handler can construct D1WorkforceRunner and run one claimed job.
const runner = new D1WorkforceRunner({ queue, workforce, owner: crypto.randomUUID() });
await runner.runOne();
```

The model IDs above are examples from the provider's published model catalog, not a guarantee that a given account currently has access. Verify the account's available models and rate limits before use. Do not send confidential or personal data to a provider unless the data terms and user authorization permit it.


## Cloud background execution (feature-gated)

The existing `workers/ma-cloud-workspace/index.js` now exposes:
- `POST /api/workforce/tasks` to enqueue a prompt for `research`, `data`, or `clerk`.
- `GET /api/workforce/tasks` to inspect queue state, optionally filtered by status.
- A scheduled handler that can claim up to three jobs concurrently and hand each to the workforce.

All routes require the existing admin bearer token. Processing is disabled unless `MA_WORKFORCE_ENABLED` is exactly `"true"`; the scheduled handler also requires `GROQ_API_KEY`. Role-specific model IDs can be overridden with `MA_RESEARCH_MODEL`, `MA_DATA_MODEL`, `MA_CLERK_MODEL`, and `MA_CHECKER_MODEL`. The default model is GPT-OSS 20B. Set provider credentials only as Worker secrets.

A temporary worker-capacity conflict returns a task to the queue without consuming its retry budget. A reclaimed lease can resume interrupted task records; a previously persisted completed result is reconciled rather than executed twice. The queue uses a single conditional SQL claim to prevent two runners from claiming the same queued row.

This is code-ready but NOT activated. No cron trigger, secret, feature flag, migration, Worker setting, or deployment has been changed. Before enabling it, verify the existing D1 database and its billing eligibility, apply migration 0005 only to a backed-up disposable/staging database first, confirm the scheduled-trigger quota is free for the account, configure the secret, and run restart/concurrency/lease-expiry tests. A scheduled trigger must be configured separately; merely having a `scheduled()` handler does not make the Worker run periodically.

## Provider eligibility and current activation state

Groq documents an OpenAI-compatible chat endpoint and API-key authentication. Its free-plan limits are account/model-specific; the provider's live Limits page is authoritative. Groq says inference inputs/outputs are not retained by default, with limited exceptions for reliability/abuse monitoring. A free account/API key has not been supplied to this repository, so the adapter is ready but no live model call has been activated. Do not upgrade to a paid tier or attach a payment method.

## Memory and queue durability boundary

D1 write safety:
- D1 adapters require the native batch() API. Queue completion, review handoff, retry/failure state, worker task-profile updates, and task-count maintenance are grouped into transactional batches.
- Expired lease recovery updates the durable queue and the matching worker-scoped task profile together. A retry returns both records to queued; an exhausted retry budget marks both failed.
- Queue-to-profile synchronization matches both task_id and worker_id; it must never update another specialist's profile even if a task identifier is reused in that specialist's separate history.
- Completion/review finalization requires the corresponding worker task profile to exist before the queue row can be finalized. Lease owner and expiry are checked in the same conditional update.
- Input sizes, status values, memory types, list limits, and identifier lengths are validated before writes. Memory insertion and pruning are one batch.
- Workforce POST accepts an optional Idempotency-Key header (or idempotency_key field). The key is hashed into a stable task ID; identical retries return the existing task, while reuse with a different worker or payload returns HTTP 409.
- SQLite migration validation exercises single-claim behavior, rollback after an injected second-write failure, retry recovery, and cross-worker isolation. This is a local compatibility test, not proof of production D1 schema or remote concurrency.

`InMemoryAgentStore` and `InMemoryTaskQueue` are volatile. They are useful for tests and same-process orchestration only; they do not survive restart. Use the D1 adapters for durable state only after the cloud safety gates pass.

Migration `0005_agent_workforce.sql` now describes durable worker profiles, isolated memory, task records, and a lease-based queue. `D1AgentStore`, `D1TaskQueue`, and `D1WorkforceRunner` adapters are implemented in source and covered by schema/runner tests. They are NOT connected to a live database or scheduled Worker. A deployment still requires the existing D1 schema/billing gate, a disposable D1 concurrency/restart test, and explicit approval to make any cloud change. The existing D1 schema/table discrepancy and unverified billing/eligibility remain blocking gates. Migration files are design artifacts only until the existing database is reconciled, backed up, tested on a disposable database, and restart/lease/recovery/rollback tests pass. Never claim offline processing before that is completed.

## Safety and limits

- API keys are supplied at runtime and never written to worker memory or task records.
- The Groq adapter limits prompts to 20,000 characters, applies a request timeout, and forwards cancellation signals.
- Each worker's memory is scoped by worker identity. The D1 adapter scopes every profile, memory, and task query by worker identity; database constraints enforce worker ownership.
- The reviewer is separate from the specialist execution function. It must fail closed.
- The D1 queue adds persisted lease ownership, bounded attempts, retry and expired-lease recovery. The in-memory queue remains for tests and local same-process use only.
- Do not expose shell, filesystem, account, payment, or other sensitive tools directly to model output. Sensitive actions must still pass the AgentRuntime PolicyEngine and explicit approval.
- No cloud deployment, paid API, or billing change is performed by these modules.


## Restart and outage recovery checks

The D1 lease recovery path distinguishes an interrupted task from a task whose result was already durably saved:
- A connection loss before claim leaves the task queued.
- A process stop after claim leaves a time-limited lease. After expiry, a new runner can reclaim it; the old owner cannot finalize after ownership changes.
- If a specialist result was saved before the process stopped, recovery preserves the worker's terminal result and requeues the queue row only for reconciliation. The runner reads that saved result and finalizes the queue without calling the specialist again.
- Repeated crashes without a saved result consume the bounded attempt budget and eventually move the task and worker profile to failed.
- Queue and worker-profile recovery updates run in one D1 batch.

The CI SQLite fixture now exercises these transitions, including repeated restarts and the result-saved/queue-not-finalized crash window. This is deterministic local SQL validation, not a live Cloudflare D1 outage test; remote D1 restart, networking, and backup/restore checks remain staging gates.


## Renewable lease protection

A durable runner renews its D1 lease while specialist execution and independent review are running. If renewal fails, it aborts the in-flight model request, stops processing, and does not attempt to finalize or fail the queue with stale ownership. An aborted worker leaves its task profile recoverable; the next valid lease owner can resume it. Renewal stops before final queue handoff, after a final successful renewal has been awaited.

The Groq adapter receives the abort signal for both specialist and checker calls. This prevents a runner that has lost its lease from continuing normal model work. As with any distributed system, remote side effects outside this runtime must still be idempotent; the lease protects MA queue ownership, not arbitrary third-party actions.
