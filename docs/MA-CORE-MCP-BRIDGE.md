# MA Core MCP Bridge

The Cloud Worker exposes a stateless Model Context Protocol (MCP) endpoint at:

`POST https://ma-cloud-workspace.vippr90.workers.dev/api/mcp`

It uses JSON-RPC over Streamable HTTP with JSON responses. It does not create MCP sessions or store client state. GET/SSE transport is not implemented; clients should use POST requests.

## Authentication and permission boundary

The endpoint accepts only an active MA agent credential belonging to an agent with the `supervisor` role and both scopes:

- `tasks:dispatch`
- `tasks:read`

It does not accept the MA administrator token. It never exposes credential, agent-management, memory-write, phone-control, arbitrary URL, shell, or general API tools. Calls are routed through the existing Worker authorization checks, so credential revocation and agent suspension take effect immediately.

Create a dedicated credential using the browser setup page at `https://ma-cloud-workspace.vippr90.workers.dev/mcp-setup`. Enter the MA Admin Token directly into that HTTPS page; it is held only in page memory and cleared after the request. The page finds an active supervisor (or creates one if none exists), issues a 30-day credential with only the two scopes above, and rotates an earlier active credential named `MA MCP Bridge` after the replacement succeeds. The one-time token is shown for copying and is never sent to this chat.

Create a dedicated credential using the administrator API:

1. Use `GET /api/agents` with the administrator bearer token and locate an active supervisor agent. If no supervisor exists, create one with `POST /api/agents` and body `{"name":"MA MCP Supervisor","role":"supervisor","dailyLimit":100}`.
2. Issue a credential for that agent:

```http
POST /api/credentials
Authorization: Bearer <MA_ADMIN_TOKEN>
Content-Type: application/json

{
  "agentId": "<SUPERVISOR_AGENT_ID>",
  "name": "MA MCP Bridge",
  "scopes": ["tasks:dispatch", "tasks:read"],
  "expiresInDays": 30
}
```

The response includes a one-time `token`. Store it in the MCP client's secret/header configuration; it cannot be retrieved again. Do not commit it to source control or paste it into public issues. Revoke it with `DELETE /api/credentials/<CREDENTIAL_ID>` using the administrator bearer token.

## Exposed tools

| Tool | Purpose | Permission |
|---|---|---|
| `ma_team_dispatch` | Queue an objective for the specialist team | `tasks:dispatch` |
| `ma_tasks_list` | List recent tasks | `tasks:read` |
| `ma_task_get` | Read task status, steps and result | `tasks:read` |
| `ma_task_messages` | Read the team's bounded message transcript | `tasks:read` |
| `ma_team_intelligence` | Read the task's team-intelligence assessment | `tasks:read` |

Dispatch is asynchronous: a successful dispatch response means the task was accepted/queued, not that the work has finished. Poll task details and intelligence to inspect progress. The dispatch call uses a request-ID-derived idempotency key so retries with the same JSON-RPC request ID do not create duplicate work.

## Generic MCP client configuration

Use the endpoint URL above and set this HTTP header in the client's secure credential store:

`Authorization: Bearer <MA_MCP_SUPERVISOR_TOKEN>`

The client should negotiate one of the supported protocol versions (`2025-11-25`, `2025-06-18`, or `2025-03-26`) and send JSON-RPC POST requests. The bridge supports `initialize`, `ping`, `tools/list`, and `tools/call`.

## Safety and limits

- Supervisor role ceiling is enforced again when the credential is authenticated.
- Only the five named tools above are callable; tool arguments are strictly bounded.
- Request bodies are limited to 64 KiB.
- No API key, provider credential, admin token, or new paid service is added by this bridge.
- The existing MA scheduler and team dispatch implementation remain responsible for execution.
- The endpoint is stateless; no session ID or persistent MCP client state is stored.
