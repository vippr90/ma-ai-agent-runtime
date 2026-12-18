# MA Multi-Intelligence Network (MA-MIN)

MA-MIN is the provider adapter and fan-out layer for MA Core. It allows MA Core to query independent model providers concurrently while retaining provider-neutral result records.

## Supported adapter protocols

- `openai-compatible`: OpenAI-compatible chat-completions endpoints. Suitable for compatible hosted APIs and self-hosted gateways when configured with the provider's documented base URL.
- `ollama`: local Ollama `/api/chat` endpoint; no API key is required.
- `anthropic`: Anthropic Messages API.
- `gemini`: Google Gemini generateContent API.

No provider credentials are bundled or persisted. Supply credentials from environment variables or a secret manager at application startup. Never commit API keys.

## Example

```js
import { MultiIntelligenceNetwork } from "./src/index.js";

const network = new MultiIntelligenceNetwork()
  .register({
    id: "local-qwen",
    type: "ollama",
    baseUrl: "http://127.0.0.1:11434",
    model: "qwen2.5"
  })
  .register({
    id: "compatible-provider",
    type: "openai-compatible",
    baseUrl: process.env.MA_AI_BASE_URL,
    model: process.env.MA_AI_MODEL,
    apiKey: process.env.MA_AI_API_KEY
  });

const result = await network.consult({
  prompt: "Review this design and identify its risks.",
  minResponses: 1
});
console.log(result.responses);
```

## Reliability and security

- Calls are concurrent and have a configurable per-provider timeout.
- A provider failure is isolated and reported; successful responses are retained.
- `minResponses` controls the minimum quorum required for a usable result.
- Provider secrets are not included in returned records or audit output.
- Provider endpoints are explicit configuration; deployers must restrict outbound network access and use trusted HTTPS endpoints.
- MA-MIN does not claim that a majority answer is correct. MA Core must perform evidence-based synthesis and independent validation.
- This layer does not execute tools proposed by a model. Route any consequential tool execution through `AgentRuntime` and its policy engine.

Hosted providers may incur charges. Use Ollama or another genuinely local model for zero-API-cost operation. No provider is activated automatically.
