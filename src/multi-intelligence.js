import { AIProviderClient } from "./provider-client.js";

export class MultiIntelligenceNetwork {
  #providers = new Map();

  register(provider) {
    const client = provider instanceof AIProviderClient ? provider : new AIProviderClient(provider);
    if (this.#providers.has(client.id)) throw new TypeError(`Provider already registered: ${client.id}`);
    this.#providers.set(client.id, client);
    return this;
  }

  list() {
    return [...this.#providers.values()].map(({ id, type, model, baseUrl }) => ({ id, type, model, baseUrl }));
  }

  async consultWithTools({ prompt, providers, system, temperature, maxTokens, tools } = {}) {
    if (typeof prompt !== "string" || !prompt.trim()) throw new TypeError("prompt is required");
    if (!Array.isArray(providers) || !providers.length || new Set(providers).size !== providers.length) {
      throw new TypeError("providers must be a non-empty array of unique provider IDs");
    }
    const selected = providers.map(id => {
      const provider = this.#providers.get(id);
      if (!provider) throw new TypeError("Unknown provider: " + id);
      return provider;
    });
    const capable = selected.find(provider => provider.type === "cloudflare-workers-ai" && typeof provider.completeWithTools === "function");
    if (!capable) return null;
    return capable.completeWithTools({ prompt, system, temperature, maxTokens, tools });
  }

  async consult({ prompt, providers, system, temperature, maxTokens, minResponses = 1 } = {}) {
    if (typeof prompt !== "string" || !prompt.trim()) throw new TypeError("prompt is required");
    if (providers !== undefined && !Array.isArray(providers)) {
      throw new TypeError("providers must be an array of unique provider IDs");
    }
    if (providers && new Set(providers).size !== providers.length) {
      throw new TypeError("providers must not contain duplicate IDs");
    }
    const selected = providers?.length
      ? providers.map(id => {
          const provider = this.#providers.get(id);
          if (!provider) throw new TypeError(`Unknown provider: ${id}`);
          return provider;
        })
      : [...this.#providers.values()];
    if (!selected.length) throw new TypeError("At least one AI provider must be registered");
    if (!Number.isInteger(minResponses) || minResponses < 1 || minResponses > selected.length) {
      throw new TypeError("minResponses must be between 1 and the selected provider count");
    }

    const settled = await Promise.allSettled(selected.map(provider =>
      provider.complete({ prompt, system, temperature, maxTokens })
    ));
    const responses = settled.filter(item => item.status === "fulfilled").map(item => item.value);
    const failures = settled.map((item, index) => item.status === "rejected"
      ? { provider: selected[index].id, error: item.reason?.message ?? "Unknown provider error" }
      : null).filter(Boolean);
    if (responses.length < minResponses) {
      const error = new Error(`Only ${responses.length} of ${selected.length} providers responded; ${minResponses} required`);
      error.code = "INSUFFICIENT_PROVIDER_RESPONSES";
      error.requested = selected.length;
      error.succeeded = responses.length;
      error.responses = responses;
      error.failures = failures;
      throw error;
    }
    return Object.freeze({
      status: failures.length ? "partial" : "complete",
      requested: selected.length,
      succeeded: responses.length,
      responses,
      failures
    });
  }
}
