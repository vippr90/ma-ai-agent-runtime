# Changelog

## 0.4.0 - 2026-12-08
- Add optional `ma.skills.catalog.update` tool for exact-version, trusted publisher updates.
- Require the installed package's current SHA-256 digest and route update through Agent Runtime policy approval.
- Keep updated Skills disabled and require fresh trust; old approval receipts do not authorize new package bytes.
- Add end-to-end tests for signed catalog update, approval gating, atomic Registry replacement, and trust revocation.

## 0.3.0

- Add a dependency-injected adapter for MA-AI Skill Registry.
- Add list, inspect, integrity verification, static evaluation, and host-executor invocation tools.
- Require Registry trust/enablement and Agent Runtime policy approval before Skill invocation.
- Never dynamically import or execute a Skill package entrypoint.
- Document sandbox, trust-state, and time-of-check/time-of-use limitations.

## 0.2.0

- Add safe in-process pause/resume and pending-task cancellation.
- Prevent replay of completed tool calls after approval.
- Add explicit, single-use approval matching task ID and tool name.
