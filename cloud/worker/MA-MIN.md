# MA-MIN Cloudflare Worker integration

The `ma-cloud-workspace` Worker exposes an authenticated MA-MIN inference API. Provider endpoints are fixed in code (no caller-supplied URLs), and API keys are read only from Worker secrets.

## Configure providers

Set the non-secret Worker variable `MA_MIN_PROVIDER_CONFIG` to a JSON array. Example:

```json
[
  { "id": "openai", "model": "gpt-4.1-mini", "enabled": true },
  { "id": "gemini", "model": "gemini-2.5-flash", "enabled": true }
]
```

Supported IDs and corresponding Worker secret names:

| ID | Endpoint | Secret |
| --- | --- | --- |
| openai | api.openai.com | OPENAI_API_KEY |
| groq | api.groq.com | GROQ_API_KEY |
| deepseek | api.deepseek.com | DEEPSEEK_API_KEY |
| mistral | api.mistral.ai | MISTRAL_API_KEY |
| cerebras | api.cerebras.ai | CEREBRAS_API_KEY |
| anthropic | api.anthropic.com | ANTHROPIC_API_KEY |
| gemini | generativelanguage.googleapis.com | GEMINI_API_KEY |

Only configured providers with their corresponding secret are reported as ready. Never put keys in `MA_MIN_PROVIDER_CONFIG`, Git, request bodies, or URLs. Add secrets through Cloudflare Worker secret management. Provider inference may incur charges according to each provider's account; do not send production requests until the account owner has configured credentials and approved the spend.

## API

All endpoints except `GET /api/health` require `Authorization: Bearer <MA_ADMIN_TOKEN>`.

- `GET /api/ai/providers` — lists configured provider IDs, model names and credential readiness (never returns secrets).
- `POST /api/ai/consult` — body: `{ "prompt": "...", "providers": ["openai", "gemini"], "minResponses": 1 }`. Selected providers run concurrently; partial success is returned when the quorum is met.
- `GET /api/ai/runs/<run-id>` — retrieves persisted run metadata and response payload.

D1 stores a SHA-256 hash of the prompt, run status, response counts and provider responses. It does not store the raw prompt. Treat returned model output as untrusted content.

## Operational limits

The Worker caps prompts at 10,000 characters, selected providers at seven, and each provider request at 25 seconds. The provider catalog uses fixed HTTPS endpoints to prevent arbitrary URL/SSRF access. A configured secret is not proof that a provider is free; verify the provider's pricing and account limits separately.
