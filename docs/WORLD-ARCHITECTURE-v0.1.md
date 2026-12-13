# MA Digital Agent — World Architecture v0.1

Status: architecture foundation / experimental. Not deployed and not connected to any third-party game.

## Goal

Give MA a provider-neutral way to enter, perceive, plan within, and act in authorized digital environments. The first target is a browser-based game. The architecture must not require the user's PC or phone to remain online.

## Design principles

1. **Identity, not intrusion:** use a game-owned account/session and documented, permitted interfaces. No memory editing, process injection, anti-cheat evasion, credential theft, or unauthorized private endpoints.
2. **Separate brain from body:** reasoning/planning is separate from the world adapter that reads state and issues actions.
3. **Structured state first:** prefer documented game APIs, accessibility/DOM semantics, and explicit game-state interfaces. Vision is a fallback, not the control loop.
4. **Durable progress:** persist task state, world checkpoints, action IDs, and outcomes. Reconnect and reconcile after interruption.
5. **Least privilege:** per-world identity, scoped session credentials, short-lived tokens, explicit allowlists, and revocation.
6. **Provider-neutral:** no Cloudflare-specific types in the core world contract.
7. **Free-first:** use existing free resources only after checking current limits. Never enable paid products, paid plans, or paid model APIs without explicit approval.

## Logical architecture

- **MA Core / Planner:** creates a bounded plan from the user's goal and current observation.
- **Policy Gate:** checks world, account, allowed action, budget, rate, risk, and approval requirements.
- **Digital Identity Vault:** stores encrypted, scoped credentials or session references. Never put secrets in prompts, logs, D1 rows, or Git.
- **World Adapter:** implements observe, act, checkpoint, resume, and close for one environment.
- **World Runtime:** schedules work, applies retries, enforces idempotency, and records audit events.
- **Memory:** stores durable task facts and strategy summaries, not raw passwords or unnecessary personal data.
- **Operator Console:** shows session status, requested permissions, action history, pause/resume, and revoke controls.

## First environment: MA World Lab

The first browser game should be a small, owned grid-world testbed, not an arbitrary commercial game. This makes the rules, state model, and automation permissions explicit. The first proof must show that MA can:

1. receive a structured observation without screenshots;
2. select an allowed action;
3. submit it with a unique idempotency key;
4. verify the resulting state;
5. checkpoint and resume after a simulated restart;
6. stop at the configured action budget.

Once this passes, evaluate an external browser game only if its publisher permits automation or provides an official API.

## Cloud execution reality

A Cloudflare Worker can host APIs and short event-driven tasks; it is not a permanently running graphical browser. A real browser game requiring a live tab needs a browser runtime somewhere. The preferred progression is:

- **Phase A:** server-authoritative MA World Lab with D1 state; no persistent browser process required.
- **Phase B:** browser adapter for a permitted external game, using a supported browser runtime and short-lived sessions.
- **Phase C:** evaluate a persistent remote browser/container only if an actually free tier meets session duration and resource needs. Do not assume a free always-on VM exists.

The existing Windows PC is not a required host. It may be used only for optional local development when online.

## Initial deployment boundary

The existing MA Cloud Workspace Worker and D1 database were discovered. The Worker reports usage model `standard`; the D1 database currently reports zero tables. This foundation therefore does not claim a verified free deployment. Do not deploy or run paid resources until account plan, usage model, and current limits are confirmed.

## Milestones

- [x] Inspect existing MA Agent Runtime and MA Cloud Workspace.
- [x] Define provider-neutral world adapter contract.
- [x] Define deterministic action engine and tests.
- [ ] Add durable D1 persistence and authenticated API integration.
- [ ] Build browser-based MA World Lab UI.
- [ ] Verify pause/restart/resume and idempotency end-to-end.
- [ ] Confirm free-tier budget and deploy only after verification.
- [ ] Select a permitted external browser game for adapter #2.

## Non-goals

- Bypassing anti-cheat, CAPTCHA, access controls, or publisher restrictions.
- Reverse engineering private APIs or using undocumented endpoints.
- Storing raw account passwords.
- Claiming continuous browser execution when no browser runtime is active.


## Verified platform constraints (checked 2026-12-14)

- Cloudflare Workers Free: 100,000 requests/day and 10 ms CPU per invocation; Workers Paid / Standard is a separate paid plan.
- Cloudflare Browser Run Free: 10 browser minutes/day, 3 concurrent sessions, and 60-second browser timeout. This is suitable for short smoke tests, not a continuously running game client.
- Therefore the first world should be server-authoritative and checkpointable. Browser execution is a short-lived interface, not the persistent brain or long-running host.
- The connected MA Cloud Worker currently reports `usage_model: standard`. Treat it as potentially billable and do not deploy changes until the account plan and spending guardrails are explicitly verified.
