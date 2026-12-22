# MA Multi-AI Chat Room

The first MA Multi-AI Chat Room is a two-agent, human-in-the-loop conversation room hosted by the existing MA Cloud Workspace Worker.

## Entry point

Open `/multi-ai-chat` on the MA Cloud Workspace host. Authenticate with the existing `MA_ADMIN_TOKEN`. The browser keeps the token in page memory only.

## Participants

- **AI A — Analyst:** initiates analysis and develops proposals.
- **AI B — Challenger:** reviews the previous AI response, tests assumptions, and adds a distinct view.
- **L.N. — Human:** can post at any time after the current bounded exchange finishes, or stop the active exchange.

Each user message starts one alternating exchange of at most 12 AI responses (six per model). A new user message can interrupt an active exchange at any time. It supersedes the active run ID; an in-flight model request may finish, but its stale response is discarded and no later turn from the superseded exchange is started. The Stop control remains available as an explicit stop.

## Runtime

- The Worker routes authenticated API calls to a room-specific Durable Object.
- Durable Object SQLite storage persists the room history and one-time WebSocket tickets.
- WebSocket tickets are random, expire after two minutes, and can be consumed once.
- The room retains the most recent 200 messages.
- AI calls reuse MA-MIN and the existing Cloudflare Workers AI binding.
- Default models match the existing MA Cloud Workspace defaults. Optional model overrides: `MA_CHAT_MODEL_A` and `MA_CHAT_MODEL_B`.

## API

All non-WebSocket endpoints require the existing admin bearer token.

- `POST /api/chat-room/:roomId/ticket` — issue a short-lived WebSocket ticket.
- `GET /api/chat-room/:roomId/messages` — retrieve history and running state.
- `POST /api/chat-room/:roomId/messages` — add a human message and start the bounded AI exchange.
- `POST /api/chat-room/:roomId/stop` — stop further AI turns.
- `GET /api/chat-room/:roomId/ws?ticket=...` — one-use ticket-authenticated WebSocket.

Room IDs are limited to 1–64 ASCII letters, digits, underscores, and hyphens.

## Cost and safety

No external paid provider or new paid service is configured. The feature uses the existing Cloudflare Workers AI binding; free quota and account-level billing limits remain governed by the Cloudflare account. The application does not automatically fall back to a paid external provider.

AI output is untrusted text. This chat room does not grant either model tools, shell access, filesystem access, or authority to change MA Core. The existing MA Agent Runtime policy boundary remains separate.
