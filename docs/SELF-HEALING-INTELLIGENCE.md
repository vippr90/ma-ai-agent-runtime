# MA Self-Healing Intelligence

MA Self-Healing Intelligence combines privacy-minimized incident capture, deterministic diagnosis, bounded reconciliation, isolated code changes, and independent verification.

## Current runtime capability

- Captures unhandled Worker API exceptions and failed task steps as structured incidents.
- Groups recurring failures by a stable source-and-error-code fingerprint.
- Stores only an allowlisted route/method/component context. Raw exception messages, stack traces, request bodies, prompts, provider responses, credentials and memory contents are excluded.
- Classifies incidents with deterministic rules and provides a repair recommendation.
- Exposes an administrator-only incident report at `GET /api/system/incidents`.
- Reuses the existing bounded `runSelfHealing` reconciliation for the two known-safe D1 state inconsistencies.

## Safety boundary

The incident engine does not generate or execute arbitrary code, replay provider calls, retry external side effects, change credentials or permissions, edit memory, or deploy code. Its initial automatic action is deliberately `none` for every incident class. Unknown failures are recorded as unknown and require investigation.

Code repair belongs in a separate Git branch and isolated CI run. A proposed change must pass the complete test suite, Worker dry-run, security checks and independent adversarial verification before it can be considered for release. Failed verification must leave the production branch untouched.

## Free-first operating model

The runtime adds no paid provider, external server, or third-party runtime dependency. AI-assisted diagnosis can later use an already-configured provider under existing MA-MIN policies and available free quotas; it must not activate a paid provider or incur charges automatically.

## API

`GET /api/system/incidents` — administrator-only, bounded open-incident report with severity counts, safe context and deterministic recommendations.

Existing endpoints remain:
- `GET /api/system/diagnostics` — read-only infrastructure diagnostics.
- `POST /api/system/self-healing` — bounded safe-state reconciliation.

## Source inspirations

The workflow borrows concepts, not runtime dependencies, from:
- [Self-Healing Agents](https://github.com/psyduckler/self-healing-agents): detect → diagnose → repair → verify → learn.
- [Prove It](https://github.com/Pablo-aps/prove-it): adversarial, evidence-based verification.
- [OpenSelfHosting Skills](https://github.com/OpenSelfHosting/skills): systematic debugging and test-driven changes.

These projects are not bundled or executed by MA Core.


## Root-cause analysis and repair planning

The administrator-only `GET /api/system/repair-plan/{incidentId}` endpoint creates a deterministic plan from the stored incident classification and allowlisted context. Each plan separates a primary hypothesis from alternatives, lists evidence to collect, proposes bounded remediation steps, defines verification gates and includes rollback guidance.

The plan is explicitly advisory-only. A structural verifier rejects plans without evidence, remediation, verification or rollback, and rejects any plan that enables automatic patching, production mutation or deployment. No model call is made and no provider quota is consumed. This keeps diagnosis available without activating paid services or exposing incident details to external providers.

## Independent verification boundary

The plan verifier checks completeness and safety policy; it does not claim that a code patch is correct. A future repair-candidate gate must independently reproduce the defect, run regression and full CI tests, inspect the patch for security impact, and verify rollback before any release. Production deployment remains a separate controlled step.
