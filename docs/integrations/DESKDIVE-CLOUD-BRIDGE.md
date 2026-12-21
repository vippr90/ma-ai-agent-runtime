# MA DeskDive Cloud Bridge (experimental)

**Status:** MA Cloud Worker and D1 schema deployed successfully on 2026-12-21. CI passed on Node.js 20/22/24. The PC is not yet paired; one-time pairing endpoint is enabled and a local bootstrap installer is prepared.

## Design

- MA Cloud Worker authenticates the administrator and the paired desktop device.
- D1 stores device hashes and a short-lived command queue.
- The Windows agent makes outbound HTTPS polling requests only. No inbound PC port, public tunnel, or Desktop Commander dependency is required.
- The agent starts the local DeskDive MCP stdio process and forwards only allowlisted MCP tool calls.
- DeskDive remains the local enforcement point for confirmation, physical takeover, and emergency stop. The cloud bridge must not synthesize approvals or disable those controls.

## Files

- `cloud/worker/src/desktop-bridge.js`: admin pairing, device polling, command queue, result endpoints.
- `cloud/worker/schema.sql`: D1 tables.
- `tools/deskdive/ma-desktop-bridge.mjs`: Node.js 20+ outbound agent; zero third-party dependencies.

## API flow

1. A one-time `MA_DESKTOP_PAIR_TOKEN` secret authorizes `POST /api/desktop-bridge/pair` with a JSON body such as `{"name":"DESKTOP-LTORF8J"}`. The pairing window is stored in D1, expires, and can be consumed only once.
2. The API returns a device-specific `ma_desktop_...` token. Store it only on the PC; never commit it or paste it into GitHub. The bootstrap installer protects it with Windows DPAPI.
3. The PC agent polls `GET /api/desktop-bridge/agent/next` with that token.
4. An authenticated administrator queues a tool call using `POST /api/desktop-bridge/commands` with `{"deviceId":"...","tool":"desktop_observe","arguments":{}}`.
5. The PC agent invokes the local DeskDive MCP tool and posts the result to `POST /api/desktop-bridge/agent/result`.

Allowed MCP tool names are limited to `desktop_observe`, `desktop_act`, `session_status`, `session_resume`, and `session_stop`. The bridge does not expose a remote shell or arbitrary process execution. DeskDive remains responsible for validating tool arguments and local safety prompts.

## Run the agent (after deployment and pairing)

PowerShell:

```powershell
$env:MA_DESKTOP_BRIDGE_URL = "https://ma-cloud-workspace.vippr90.workers.dev"
$env:MA_DESKTOP_BRIDGE_TOKEN = "<one-time device token>"
node "D:\Ti Teo\Nhà Phi Mã\MA-DeskDive\ma-desktop-bridge.mjs"
```

The agent requires DeskDive v0.4.1 on PATH and Node.js 20+. Keep the token in a protected local secret store for persistent use; do not place it in this repository or a shared config file.

## Operational boundaries

- This removes Desktop Commander's monthly tool-call quota from the control path; it does not remove Cloudflare Free request/CPU/D1 limits.
- The PC must remain powered on, connected to the Internet, and running the bridge process.
- Commands expire after two minutes if not claimed.
- Device tokens are stored as SHA-256 hashes and can be revoked by an administrator.
- The initial implementation uses bounded polling, not WebSockets or Durable Objects, to avoid new paid resources and keep the design compatible with the existing Worker/D1 deployment.
- Before production use, run syntax checks, deploy the D1 schema and Worker, pair the PC, verify observe/status/stop, then test allowed input actions while physically monitoring the DeskDive confirmation UI.
- Never send sensitive screenshots or credentials unless the user explicitly requests the relevant action.

## Current limitation

The Worker API, D1 schema, and pairing secret are deployed. The PC has not yet been paired because the connected Desktop Commander remote-control allowance is exhausted. A one-click bootstrap installer is prepared for the user to run locally. Do not tell the user that cloud PC control is live until pairing, local agent start, and an end-to-end screenshot round trip have all succeeded. The ChatGPT-side command interface still needs to be connected to the MA Core command router before this chat can invoke desktop actions directly.
