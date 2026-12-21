# MA DeskDive Cloud Bridge (experimental)

**Status:** The outbound PC agent, command relay, pairing, and visual-observation transport are deployed. The agent now starts or reuses DeskDive's official resident daemon before launching MCP, so CLI session management and MCP share the same local IPC owner. Live operation must still be verified from a fresh heartbeat and command round trip.

## Design

- MA Cloud Worker authenticates the administrator and the paired desktop device.
- D1 stores device hashes and a short-lived command queue.
- The Windows agent makes outbound HTTPS polling requests only. No inbound PC port, public tunnel, or Desktop Commander dependency is required.
- The agent first checks `deskdive --json daemon status`; if unavailable, it starts the official resident service with `deskdive --json daemon start`. It then launches the local DeskDive MCP stdio process, which attaches to the same daemon IPC endpoint, and forwards only allowlisted MCP tool calls.
- DeskDive remains the local enforcement point for confirmation, physical takeover, and emergency stop. The cloud bridge must not synthesize approvals or disable those controls.

## Files

- `cloud/worker/src/desktop-bridge.js`: admin pairing, device polling, command queue, result endpoints.
- `cloud/worker/schema.sql`: D1 tables.
- `tools/deskdive/ma-desktop-bridge.mjs`: Node.js 20+ outbound agent; zero third-party dependencies. It extracts DeskDive's JPEG MCP content and uploads it to the authenticated visual-observation endpoint.

## API flow

1. A one-time `MA_DESKTOP_PAIR_TOKEN` secret authorizes `POST /api/desktop-bridge/pair` with a JSON body such as `{"name":"DESKTOP-LTORF8J"}`. The pairing window is stored in D1, expires, and can be consumed only once.
2. The API returns a device-specific `ma_desktop_...` token. Store it only on the PC; never commit it or paste it into GitHub. The bootstrap installer protects it with Windows DPAPI.
3. The PC agent polls `GET /api/desktop-bridge/agent/next` with that token.
4. An authenticated administrator queues a tool call using `POST /api/desktop-bridge/commands` with `{"deviceId":"...","tool":"desktop_observe","arguments":{}}`.
5. The PC agent invokes the local DeskDive MCP tool (or the fixed official CLI Resume mapping described below). For `desktop_observe`, it sends the JPEG to `POST /api/desktop-bridge/agent/observation` and posts only the observation metadata in the command result.

Allowed command names are limited to `desktop_observe`, `desktop_act`, `session_status`, `session_resume`, and `session_stop`. `session_resume` is a special, fixed mapping to the official `deskdive --json session resume` CLI command because DeskDive v0.4.x MCP `session_resume` is read-only. The agent verifies the result with MCP `session_status`. No remote shell, arbitrary executable, or caller-supplied CLI arguments are exposed. DeskDive's daemon remains responsible for session state and its local safety controls.

## Windows bootstrap

After the bootstrap PR is merged and deployed, run `tools/deskdive/install-cloud-bridge.ps1` once on the Windows PC. It installs a portable, checksum-verified Node.js runtime, downloads the MA agent, pairs with a short-lived one-time code, stores the device token with Windows DPAPI, and registers a per-user logon task. The task runs in the interactive desktop session and reconnects through outbound HTTPS. On first MCP initialization, the agent checks the daemon status and starts the resident daemon if needed; it does not start a second daemon when one is already available. It does not expose a PC port.

The script is safe to rerun after successful pairing: it reuses the DPAPI-protected device token instead of consuming another pairing code.

## Run the agent manually (diagnostics only)

PowerShell:

```powershell
$env:MA_DESKTOP_BRIDGE_URL = "https://ma-cloud-workspace.vippr90.workers.dev"
$env:MA_DESKTOP_BRIDGE_TOKEN = "<one-time device token>"
node "D:\Ti Teo\Nhà Phi Mã\MA-DeskDive\ma-desktop-bridge.mjs"
```

The agent requires DeskDive v0.4.1 and Node.js 20+. The bootstrap installer manages these dependencies and token protection.


## Visual channel

- `POST /api/desktop-bridge/agent/observation` accepts only authenticated device uploads of JPEG images tied to a currently running command.
- The image is limited to 280 KiB; the agent requests an 800×600 observation by default and retries at 640×480 if needed.
- D1 retains only the newest image per device. The admin endpoint `GET /api/desktop-bridge/observations/latest?deviceId=...` returns the image as base64 JSON; `GET /api/desktop-bridge/observations/{id}/image` returns raw JPEG bytes.
- Retrieval is administrator-authenticated, private/no-store, and observations expire after 15 minutes. R2 is not enabled on this Cloudflare account, so no R2 bucket or paid service is being provisioned.
- The existing connected Cloudflare connector can retrieve the latest JPEG from D1 and return its bytes as image content to the assistant. No separate ChatGPT connector or R2 bucket is required for this path. End-to-end PC-to-model image delivery remains unverified until a live agent uploads a real screenshot.

## Operational boundaries

- This removes Desktop Commander's monthly tool-call quota from the control path; it does not remove Cloudflare Free request/CPU/D1 limits.
- The PC must remain powered on, connected to the Internet, and running the bridge process.
- Commands expire after two minutes if not claimed.
- Device tokens are stored as SHA-256 hashes and can be revoked by an administrator.
- The initial implementation uses bounded polling, not WebSockets or Durable Objects, to avoid new paid resources and keep the design compatible with the existing Worker/D1 deployment.
- Before production use, run syntax checks, deploy the D1 schema and Worker, pair the PC, verify observe/status/stop, then test allowed input actions while physically monitoring the DeskDive confirmation UI.
- Never send sensitive screenshots or credentials unless the user explicitly requests the relevant action.


## ChatGPT operator path

The assistant's connected Cloudflare tool can operate the existing D1 queue directly:

1. Insert a command row for the active device using only `desktop_observe`, `desktop_act`, `session_status`, `session_resume`, or `session_stop`; set a two-minute expiry.
2. Poll the command row until it becomes `completed`, `failed`, or `expired`, then read `result_json`.
3. For an observation, read the latest `image_base64` from `desktop_bridge_observations` and return it to the assistant as `image/jpeg` content.

This is a privileged operator path. Never insert arbitrary tool names, shell commands, or commands that bypass DeskDive's local confirmation and physical takeover gates.

## Current limitation

The Worker API, D1 schema, pairing flow, and Visual Bridge are deployed. The connected Desktop Commander remote-control allowance is exhausted; do not retry it. Do not claim live operation without checking a fresh heartbeat, command execution, and screenshot retrieval. Do not tell the user that cloud PC control is live until heartbeat, command execution, and screenshot retrieval are verified. The assistant can use the existing Cloudflare connector as its command interface: insert only allowlisted tool commands into `desktop_bridge_commands`, poll `status`/`result_json`, and retrieve the corresponding `desktop_bridge_observations` image. This avoids Desktop Commander and does not require a separate ChatGPT app. This path is still pending an end-to-end test with a live PC agent.


## Explicit session recovery

DeskDive v0.4.x defines MCP `session_resume` as a read-only status check; it does not issue a Resume request. The agent therefore ensures the official resident daemon is running before it starts MCP. When an authenticated operator queues the already-allowlisted `session_resume` command, the Windows agent invokes exactly `deskdive --json session resume` through that daemon's local IPC path, then verifies the state using MCP `session_status`. The command name and arguments are fixed in the agent; remote callers cannot select another executable or pass CLI arguments. A failed CLI request is returned as a failed bridge command. This is the documented DeskDive control path, not a bypass of local confirmation or an arbitrary shell.
