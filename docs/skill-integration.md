# Skill Registry ↔ Agent Runtime integration

This adapter connects the local MA-AI Skill Registry to the policy-governed Agent Runtime without importing or executing code from installed Skill packages.

## Security model

- **Read-only discovery:** `ma.skills.list` and `ma.skills.inspect` list, inspect, verify integrity, and run the Registry's static heuristic evaluator.
- **Explicit trust gate:** `ma.skills.invoke` refuses Skills unless Registry state says they are enabled and trusted.
- **Integrity gate:** invocation re-computes the installed Skill digest and compares it with the digest recorded by the Registry.
- **Provenance gate:** when supported by the Registry version, invocation checks that recorded provenance still matches current installed bytes; inspection exposes the provenance report.
- **Static gate:** critical findings block invocation. A `review-required` verdict is allowed only because the Registry's enable flow requires an explicit acknowledgement for non-critical findings.
- **Host executor only:** Skill package entrypoints are never dynamically imported. The application must inject a trusted executor function for each Skill ID.
- **Runtime policy:** every invocation is still a normal Agent Runtime tool call. Use `confirm` or `restricted` policy; do not use `open` for untrusted or consequential workflows.

The adapter deliberately uses dependency injection. It does not require the Registry package to be published to npm or assume a shared filesystem layout. Optionally pass a catalogProvider with load() and findUpdates(catalog, installedSkills) methods to register ma.skills.catalog.list and ma.skills.catalog.updates. The host can implement these with the Registry fetchRemoteCatalog() and findCatalogUpdates() APIs. Both tools are metadata-only; neither downloads nor installs packages. If the provider also supplies install(entry), the adapter registers ma.skills.catalog.install. Configure PolicyEngine with requireApprovalFor containing "ma.skills.catalog.install"; installation then occurs only after the normal Agent Runtime approval flow and the installed Skill remains disabled.

## Example

```js
import { AgentRuntime, ToolRegistry, PolicyEngine, registerSkillAgentTools } from "@ma-ai/agent-runtime";
import { SkillRegistry } from "ma-ai-skill-registry";

const registry = new SkillRegistry("./.ma/skills");
const tools = new ToolRegistry();

// This executor is application-owned code, reviewed and controlled by the host.
// It is NOT loaded from the Skill's entry file.
const trustedExecutors = new Map([
  ["hello-skill", async (input) => ({ greeting: `Hello, ${input.name ?? "world"}` })]
]);

registerSkillAgentTools({ tools, registry, executors: trustedExecutors });

const runtime = new AgentRuntime({
  tools,
  policy: new PolicyEngine({
    mode: "restricted",
    allow: ["ma.skills.list", "ma.skills.inspect", "ma.skills.invoke"],
    requireApprovalFor: ["ma.skills.invoke"]
  })
});

const result = await runtime.run({
  taskId: "skill-task-001",
  steps: [{
    tool: "ma.skills.invoke",
    input: { skillId: "hello-skill", input: { name: "MA" } }
  }]
});

// If result.status === "awaiting_approval", authenticate the approver in the
// host application, then call runtime.resume(taskId, matchingApproval).
console.log(result);
```

Before invocation, install the Skill and explicitly enable it through the Registry after reviewing its manifest, digest, and static report. The executor must be independently reviewed and registered by the host application.

## Deliberate limitations

This is an integration boundary, not a sandbox or a complete Skill execution engine.

- The Registry's static evaluator is heuristic and can miss malicious or unsafe behavior.
- The Registry's local trust state and digest file are not cryptographically signed or tamper-proof against a hostile local process.
- The executor runs with the host process's permissions. Use process isolation, least privilege, timeouts, resource limits, and authenticated approvals before production use.
- Manifest permission declarations are not enforced by this adapter.
- There is a possible time-of-check/time-of-use race if another local process modifies a Skill between verification and host execution.
- Pending tasks and audit records remain in-memory in Agent Runtime v0.3.x.

For these reasons, the default architecture should use Skills as reviewed capabilities invoked through host-owned adapters—not arbitrary package code loaded into the MA process.


### Signed catalog updates
If the catalog provider also supplies `update(entry, { expectedCurrentDigest, acceptFindings })`, the adapter registers `ma.skills.catalog.update`. The tool requires an exact Skill ID, catalog version, and the installed package's current SHA-256 digest. It checks that the catalog identifies a newer version with a verified publisher attestation, then calls the provider update callback. Configure PolicyEngine with `requireApprovalFor` containing `ma.skills.catalog.update`; the package download and atomic update happen only after approval. The Registry update operation leaves the new version disabled, preserves old trust receipts as history only, and requires a fresh trust decision before invocation. Set `acceptFindings: true` only when a human has reviewed the non-critical static findings.
