# DeskDive on MA — installation and cloud-use boundary

**Reviewed release:** v0.4.1  
**Windows target:** x86_64-pc-windows-msvc  
**Upstream:** https://github.com/lymvista/DeskDive  
**Official release archive:** https://github.com/lymvista/DeskDive/releases/tag/v0.4.1  
**Status:** DeskDive v0.4.1 is installed on the Windows PC. MA Cloud command relay from PR #39 is merged and deployed. A paired device record exists, but no agent heartbeat has been observed; Visual Bridge changes are in a follow-up PR.

## What is deployable where

DeskDive is a native desktop runtime. Its Windows backend uses Win32 screen/input APIs; its daemon owns a local desktop session and local named-pipe IPC. Its MCP interface is a local stdio process. It is not a Worker module and cannot control a physical Windows desktop from a Cloudflare Worker by itself.

Cloudflare R2 is not currently enabled on the connected MA Cloudflare account (the account API returned error 10042: enable R2 in the Cloudflare Dashboard). No R2 subscription or paid resource was created. The upstream GitHub Release already hosts the official binary and checksum manifest, so MA can reference that cloud-hosted release without duplicating the binary.

## Safe installation path

Download the installer, inspect it, then run the local copy from PowerShell on the Windows PC:

```powershell
$installer = Join-Path $env:TEMP 'install-deskdive.ps1'
Invoke-WebRequest 'https://raw.githubusercontent.com/vippr90/ma-ai-agent-runtime/main/tools/deskdive/install-windows.ps1' -OutFile $installer
Get-Content $installer   # review before execution
powershell -NoProfile -ExecutionPolicy Bypass -File $installer
```

The script:
1. Downloads only the official v0.4.1 Windows x64 release archive and SHA256SUMS.
2. Verifies the archive hash before extraction; aborts on mismatch.
3. Extracts to `%LOCALAPPDATA%\DeskDive\bin`.
4. Adds that directory to the current user's PATH.
5. Runs `deskdive --version` and `deskdive doctor --json`.

It does not add model credentials or edit Codex/Claude/Cursor/other MCP configuration. The separate Cloud Bridge task starts the official DeskDive resident daemon on demand before MCP attaches, and reuses an existing daemon when one is already running.

## Cloud-to-PC control: actual boundary

There are two materially different requirements:

- **No inbound connection / no open PC port:** technically achievable with an outbound-only PC agent that initiates an authenticated connection to MA Cloud. The PC still runs a local process, because only a local process can call Win32 APIs and display DeskDive's human confirmation overlay.
- **No PC process and no network connection whatsoever:** cannot control that PC's screen, mouse, or keyboard. A cloud file store or Worker cannot inject input into a disconnected endpoint.

DeskDive's current upstream MCP interface is stdio/local. It does not provide a ready-made authenticated Cloudflare command-polling endpoint. A cloud relay therefore requires a separately engineered, least-privilege outbound bridge that invokes the local DeskDive interface, authenticates the device, limits commands, logs actions, and preserves the local physical confirmation/stop gates. Do not expose DeskDive MCP or desktop-control endpoints directly to the public internet.

## MA integration decision

- Keep the binary distribution pinned to the official GitHub release; do not commit executable binaries or credentials to MA source.
- Do not deploy DeskDive inside the MA Worker.
- Start the resident daemon only through the paired per-user Cloud Bridge lifecycle; do not modify an MCP host config.
- A future MA bridge must be outbound-only, opt-in, device-bound, revocable, allowlisted, auditable, and fail-closed. It must never approve local confirmation gates remotely.
- The local DeskDive runtime is operational. Until the paired agent reports a heartbeat and an end-to-end command plus screenshot round trip is verified, DeskDive is **not yet confirmed usable by MA Cloud to control the PC**.

## Source references

- Setup and safety instructions: https://github.com/lymvista/DeskDive/blob/main/skills/deskdive/SKILL.md
- Architecture: https://github.com/lymvista/DeskDive/blob/main/docs/architecture.md
- Security model: https://github.com/lymvista/DeskDive/blob/main/SECURITY.md
- Official checksum manifest: https://github.com/lymvista/DeskDive/releases/download/v0.4.1/SHA256SUMS


## One-time cloud bridge bootstrap

Use `tools/deskdive/install-cloud-bridge.ps1` after the one-time pairing code is generated. The script installs a portable Node.js 24 runtime with official SHA-256 verification, reuses DeskDive v0.4.1, stores the device token using current-user Windows DPAPI, and creates a Task Scheduler entry that runs only while the user is logged in. It does not require administrator privileges and opens no inbound network port.
