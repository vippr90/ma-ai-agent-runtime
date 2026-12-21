# DeskDive — MA Integration Assessment

**Status:** DeskDive v0.4.1 installed and locally verified on the user's Windows PC; MA Cloud bridge implementation is in draft PR #39 and is not deployed.  
**Upstream:** https://github.com/lymvista/DeskDive  
**Pinned release reviewed:** v0.4.1  
**License:** MIT OR Apache-2.0  
**Reviewed:** 2026-12-21

## What it is

DeskDive is a native Rust desktop-control runtime for Windows, macOS and Linux. It provides screen observation, mouse/keyboard input, overlays, a local safety gate, CLI/TUI, and an MCP server for supported local coding-agent hosts.

It is not a hosted AI model, browser-only tool, or Cloudflare Worker module.

## Compatibility with MA

| MA target | Assessment |
|---|---|
| ChatGPT-hosted Mã runtime | Cannot install a native desktop binary into this hosted runtime. |
| MA Cloud Workspace / Cloudflare Workers | Not directly compatible: it requires OS desktop APIs, a resident local daemon and a physical/local confirmation surface. |
| MA-MIN | Not an intelligence provider; it is a desktop I/O runtime. |
| Future optional desktop bridge | Potentially useful only as an explicitly enabled, separately isolated endpoint controlled by MA policy. |

## Security and operational notes

- Physical keyboard/mouse input pauses automation; emergency stop is available.
- Risky actions require confirmation on the local desktop; remote MCP callers cannot approve that gate.
- The upstream skill instructs installers to verify release SHA-256 checksums and obtain confirmation before installing binaries or changing host MCP configuration.
- Screenshots, audio and prompt text may be sent to whichever model endpoint the operator configures. Local-only operation is possible only with an appropriate local model/provider setup.
- Never place API credentials in repository files or chat.
- Do not run remote install scripts by piping them directly into a shell.

## MA decision

Do not deploy DeskDive itself to the cloud Worker. Keep it as the local desktop runtime, connected only through the separately permissioned outbound MA Desktop Bridge. Do not expose its MCP endpoint directly to the Internet.

## Official references

- Repository: https://github.com/lymvista/DeskDive
- v0.4.1 release: https://github.com/lymvista/DeskDive/releases/tag/v0.4.1
- Setup skill: https://github.com/lymvista/DeskDive/blob/main/skills/deskdive/SKILL.md
- Security policy: https://github.com/lymvista/DeskDive/blob/main/SECURITY.md
