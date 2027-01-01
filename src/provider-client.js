const DEFAULT_TIMEOUT_MS = 30_000;

function required(value, name) {
  if (typeof value !== "string" || !value.trim()) throw new TypeError(name + " is required");
  return value.trim();
}

function joinUrl(base, path) {
  const cleanBase = base.endsWith("/") ? base.slice(0, -1) : base;
  const cleanPath = path.startsWith("/") ? path.slice(1) : path;
  return cleanBase + "/" + cleanPath;
}

export class AIProviderClient {
  constructor({ id, type = "openai-compatible", baseUrl, model, apiKey, ai, timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl = globalThis.fetch }) {
    this.id = required(id, "provider id");
    this.type = type;
    this.baseUrl = baseUrl;
    this.model = required(model, "model");
    this.apiKey = apiKey;
    this.ai = ai;
    this.timeoutMs = timeoutMs;
    this.fetchImpl = fetchImpl;
    if (!["openai-compatible", "ollama", "anthropic", "gemini", "cloudflare-workers-ai"].includes(type)) {
      throw new TypeError("Unsupported provider type: " + type);
    }
    if (type === "cloudflare-workers-ai" && typeof ai?.run !== "function") {
      throw new TypeError("Cloudflare Workers AI binding is required");
    }
    if (type !== "cloudflare-workers-ai") {
      this.baseUrl = required(baseUrl, "baseUrl");
      if (typeof fetchImpl !== "function") throw new TypeError("fetch implementation is required");
    }
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1) throw new TypeError("timeoutMs must be a positive integer");
  }

  async complete({ prompt, system = "You are a helpful AI assistant.", temperature = 0.2, maxTokens = 2048 } = {}) {
    required(prompt, "prompt");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      if (this.type === "cloudflare-workers-ai") {
        const inputs = {
          messages: [{ role: "system", content: system }, { role: "user", content: prompt }],
          temperature,
          max_tokens: maxTokens
        };
        // GLM-4.7-Flash enables extended reasoning by default. In bounded
        // orchestration steps that can consume the output budget before
        // producing answer content, so request concise non-thinking mode.
        if (this.model === "@cf/zai-org/glm-4.7-flash" || this.model === "@cf/google/gemma-4-26b-a4b-it") {
          inputs.chat_template_kwargs = { enable_thinking: false };
        }
        const result = await this.ai.run(this.model, inputs);
        const text = this.#extract(result);
        if (!text) throw new Error("Provider " + this.id + " returned no text content");
        return Object.freeze({ provider: this.id, model: this.model, text, usage: result?.usage ?? null });
      }
      const request = this.#request({ prompt, system, temperature, maxTokens });
      const response = await this.fetchImpl(request.url, {
        method: "POST",
        headers: request.headers,
        body: JSON.stringify(request.body),
        signal: controller.signal
      });
      const raw = await response.text();
      if (!response.ok) throw new Error("Provider " + this.id + " returned HTTP " + response.status + ": " + raw.slice(0, 500));
      let data;
      try { data = JSON.parse(raw); } catch { throw new Error("Provider " + this.id + " returned invalid JSON"); }
      const text = this.#extract(data);
      if (!text) throw new Error("Provider " + this.id + " returned no text content");
      return Object.freeze({ provider: this.id, model: this.model, text, usage: data.usage ?? data.usageMetadata ?? null });
    } catch (error) {
      if (error.name === "AbortError") throw new Error("Provider " + this.id + " timed out after " + this.timeoutMs + "ms");
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  async completeWithTools({ prompt, system = "You are a helpful AI assistant.", temperature = 0.1, maxTokens = 1024, tools } = {}) {
    required(prompt, "prompt");
    if (this.type !== "cloudflare-workers-ai") throw new TypeError("Native function calling is currently enabled only for Cloudflare Workers AI");
    if (!Array.isArray(tools) || tools.length < 1 || tools.length > 16) throw new TypeError("tools must contain 1–16 function definitions");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const inputs = {
        messages: [{ role: "system", content: system }, { role: "user", content: prompt }],
        temperature, max_tokens: maxTokens, tools
      };
      if (this.model === "@cf/zai-org/glm-4.7-flash" || this.model === "@cf/google/gemma-4-26b-a4b-it") {
        inputs.chat_template_kwargs = { enable_thinking: false };
      }
      const result = await this.ai.run(this.model, inputs);
      const message = result?.choices?.[0]?.message ?? result?.result?.choices?.[0]?.message;
      const text = typeof message?.content === "string" ? message.content.trim()
        : Array.isArray(message?.content) ? message.content.filter(part => part && typeof part.text === "string").map(part => part.text).join("\n").trim()
        : this.#extract(result);
      const toolCalls = Array.isArray(message?.tool_calls) ? message.tool_calls.slice(0, 4).map(call => ({
        id: typeof call?.id === "string" ? call.id.slice(0, 128) : "",
        name: typeof call?.function?.name === "string" ? call.function.name : "",
        arguments: call?.function?.arguments
      })) : [];
      if (!text && !toolCalls.length) throw new Error("Provider " + this.id + " returned neither text nor tool calls");
      return Object.freeze({ provider: this.id, model: this.model, text, toolCalls, usage: result?.usage ?? null });
    } catch (error) {
      if (error.name === "AbortError") throw new Error("Provider " + this.id + " timed out after " + this.timeoutMs + "ms");
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  #request({ prompt, system, temperature, maxTokens }) {
    if (this.type === "ollama") return {
      url: joinUrl(this.baseUrl, "/api/chat"),
      headers: { "content-type": "application/json" },
      body: { model: this.model, stream: false, messages: [{ role: "system", content: system }, { role: "user", content: prompt }], options: { temperature, num_predict: maxTokens } }
    };
    if (this.type === "anthropic") return {
      url: joinUrl(this.baseUrl, "/v1/messages"),
      headers: { "content-type": "application/json", "x-api-key": this.apiKey ?? "", "anthropic-version": "2023-06-01" },
      body: { model: this.model, max_tokens: maxTokens, temperature, system, messages: [{ role: "user", content: prompt }] }
    };
    if (this.type === "gemini") return {
      url: joinUrl(this.baseUrl, "/v1beta/models/" + encodeURIComponent(this.model) + ":generateContent"),
      headers: { "content-type": "application/json", ...(this.apiKey ? { "x-goog-api-key": this.apiKey } : {}) },
      body: { systemInstruction: { parts: [{ text: system }] }, contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { temperature, maxOutputTokens: maxTokens } }
    };
    return {
      url: joinUrl(this.baseUrl, "/chat/completions"),
      headers: { "content-type": "application/json", ...(this.apiKey ? { authorization: "Bearer " + this.apiKey } : {}) },
      body: { model: this.model, temperature, max_tokens: maxTokens, messages: [{ role: "system", content: system }, { role: "user", content: prompt }] }
    };
  }

  #extract(data) {
    if (this.type === "cloudflare-workers-ai") {
      if (typeof data === "string") return data.trim();
      const legacy = data?.response ?? data?.result?.response;
      if (typeof legacy === "string" && legacy.trim()) return legacy.trim();
      const message = data?.choices?.[0]?.message ?? data?.result?.choices?.[0]?.message;
      const content = message?.content;
      if (typeof content === "string") return content.trim();
      if (Array.isArray(content)) {
        return content.filter(part => part && (part.type === "text" || typeof part.text === "string"))
          .map(part => typeof part === "string" ? part : part.text || "").join("\n").trim();
      }
      return "";
    }
    if (this.type === "ollama") return data.message?.content?.trim();
    if (this.type === "anthropic") return data.content?.filter(part => part.type === "text").map(part => part.text).join("\n").trim();
    if (this.type === "gemini") return data.candidates?.[0]?.content?.parts?.map(part => part.text ?? "").join("\n").trim();
    return data.choices?.[0]?.message?.content?.trim();
  }
}
