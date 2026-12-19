# MA Cloud Autonomous Runner

## Purpose

The Cloudflare Worker is the persistent execution host for MA task processing. It must not depend on a browser tab, ChatGPT session, or the user's PC remaining online.

## Current execution model

- Cloudflare Cron invokes the Worker once per minute.
- Each invocation records a scheduler heartbeat in D1.
- The scheduler claims at most one queued or expired orchestrated task using a lease token.
- Task state and step outputs are stored in D1 so a later invocation can recover expired leases.
- Agent role permissions and daily request quotas remain enforced by the existing runtime.

## Important scope boundary

This runner is a durable queue consumer, not yet a self-directed software engineer. It only executes tasks already placed in the D1 task queue. It does not independently discover roadmap work, browse GitHub, edit repository files, create pull requests, or deploy code. Those capabilities require a separately permissioned planner/executor integration and must be added with least privilege.

## Cost and safety guardrails

- Keep the deployment compatible with the Cloudflare Workers Free plan.
- Do not enable paid Cloudflare products or paid model providers without explicit approval.
- Respect provider availability, configured daily agent limits, and Workers AI free-tier limits.
- Do not let generated plans bypass role-based tool allowlists or approval gates.
- Never auto-merge or deploy generated code solely because an LLM says it is safe.
- Keep production secrets out of D1, logs, and task output.

## Operational note

A one-minute schedule improves queue pickup latency; it does not create work by itself. Autonomous project planning and repository mutation remain separate milestones.
