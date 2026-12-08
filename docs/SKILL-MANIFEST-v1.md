# MA-AI Skill Manifest v1 — Draft Contract

This document defines the proposed interchange format for the upcoming `ma-ai-skill-registry` repository. It is a design contract, not an implementation claim.

## Goals

- Make skills discoverable and portable across compatible MA-AI tools.
- Separate descriptive metadata from executable code.
- Carry version, compatibility, provenance, and integrity information.
- Never grant a skill permission to bypass the Agent Runtime policy engine.

## Manifest example

```json
{
  "$schema": "https://ma-ai.dev/schemas/skill-manifest-v1.json",
  "manifestVersion": "1.0",
  "id": "ma.example.text-summarizer",
  "name": "Text Summarizer",
  "version": "1.0.0",
  "description": "Summarizes a supplied text into a concise brief.",
  "publisher": {
    "name": "MA-AI Community",
    "url": "https://github.com/vippr90"
  },
  "capabilities": ["text.summarization"],
  "tags": ["text", "summarization", "productivity"],
  "runtime": {
    "name": "ma-ai-agent-runtime",
    "minimumVersion": "0.2.0"
  },
  "entrypoint": {
    "type": "workflow",
    "path": "workflow.json"
  },
  "permissions": {
    "tools": [],
    "network": false,
    "filesystem": "none"
  },
  "trust": {
    "level": "unverified",
    "reviewed": false
  },
  "integrity": {
    "algorithm": "sha256",
    "digest": "REPLACE_WITH_REAL_64_CHARACTER_SHA256"
  }
}
```

The example digest is intentionally a placeholder and must fail integrity verification until replaced with the actual content hash.

## Required fields

| Field | Requirement |
|---|---|
| `manifestVersion` | Manifest format version, independent of skill version |
| `id` | Stable reverse-domain identifier |
| `name` | Human-readable display name |
| `version` | Semantic version |
| `description` | Short purpose statement |
| `capabilities` | Machine-readable capability identifiers |
| `runtime` | Minimum compatible runtime and version |
| `entrypoint` | Declared content type and relative path |
| `permissions` | Explicit declared permission envelope |
| `trust` | Provenance/review state |
| `integrity` | Content digest metadata |

## Lifecycle

1. **Discover:** read manifest metadata without executing content.
2. **Validate:** validate required fields, version syntax, path safety, and supported manifest version.
3. **Verify:** calculate the digest over a deterministic package file set and compare it with the declared digest.
4. **Review:** inspect publisher provenance, declared permissions, and executable content.
5. **Enable:** require an explicit host-side decision. Unverified skills remain disabled by default.
6. **Execute:** translate an approved workflow into tool calls submitted to Agent Runtime. Runtime policy remains authoritative.
7. **Revoke:** disable the skill and prevent future scheduling without silently deleting its provenance record.

## Security invariants

- A skill manifest is data, never executable authority.
- Skills cannot grant themselves permissions.
- Unknown permission types fail closed.
- Path references must remain inside the skill package; reject absolute paths and traversal segments.
- Never execute a skill during discovery, validation, or integrity verification.
- The host authenticates the user who enables a skill.
- The Agent Runtime policy gate applies to every tool invocation regardless of skill trust level.
- A valid digest proves content consistency, not publisher identity or safety.

## Compatibility

The initial registry implementation should support Node.js 20+ and local directory packages. Remote catalogs, signatures, and publisher identity verification are later capabilities and must not be implied by a SHA-256 digest alone.

## Status

Draft v1.0 for implementation in `ma-ai-skill-registry`. Changes to required fields or trust semantics require a manifest version increment or a documented backward-compatible extension.
