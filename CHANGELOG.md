# Changelog

## 0.2.0 - 2026-12-08

- Add in-memory pause/resume for approval-gated tasks.
- Resume from the exact pending step without replaying completed tool calls.
- Make approvals single-use and bound to task ID and tool name.
- Add cancellation for tasks awaiting approval.
- Add regression tests for multi-step approval and cancellation.

## 0.1.0 - 2026-12-08

- Initial provider-neutral agent runtime.
- Tool registry and policy engine.
- Open, confirm, and restricted policy modes.
- Task/tool-bound explicit approval.
- Maximum step enforcement.
- Structured audit events and tool failure capture.
- Six automated tests and executable example.
- GitHub Actions CI for Node.js 20, 22, and 24.
