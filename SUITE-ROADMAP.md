# MA-AI Repository Suite — Portfolio Roadmap

This file defines the intended family of interoperable repositories. The first implementation, **MA-AI Agent Runtime**, is published as an open-source repository. The remaining repositories are planned modules, not yet implemented or published.

## Repository portfolio

| Repository | Responsibility | Dependency |
|---|---|---|
| ma-ai-agent-runtime | Tool registry, policy gate, bounded execution, audit events | None |
| ma-ai-skill-registry | Skill manifests, versioning, validation, discovery | Agent Runtime |
| ma-ai-evaluator | Test harnesses, output scoring, evidence checks, regression suites | Agent Runtime |
| ma-ai-workforce | Multi-agent task routing, delegation, result aggregation | Agent Runtime + Evaluator |
| ma-ai-bridge | Local API and adapters for desktop/mobile applications | Agent Runtime |
| ma-ai-starter-kits | Reference integrations, examples, templates, deployment recipes | All stable modules |

## Shared engineering rules

- Each repository has its own README, license, changelog, tests, security policy, and CI workflow.
- Keep core modules provider-neutral; provider integrations belong in adapters.
- No paid API is required for local unit tests.
- Every external action must pass through explicit policy and authorization boundaries.
- Secrets, tokens, private user data, and machine-specific configuration must never be committed.
- Version public interfaces with semantic versioning.
- Promote a module from experimental to stable only after documented tests and compatibility checks.

## Delivery stages

1. **Foundation:** `ma-ai-agent-runtime` published; v0.2.0 merged to main with safe pause/resume and passing CI.
2. **Knowledge assets:** implement `ma-ai-skill-registry`.
3. **Trust and quality:** implement `ma-ai-evaluator`.
4. **Orchestration:** implement `ma-ai-workforce`.
5. **Device integration:** implement `ma-ai-bridge`, then evaluate MA-PhoneBridge integration.
6. **Adoption:** publish `ma-ai-starter-kits` with runnable end-to-end examples.

## Current truth

Only the first repository currently has implemented source code and verified GitHub Actions CI. Other names are architecture commitments and backlog, not completed products.
