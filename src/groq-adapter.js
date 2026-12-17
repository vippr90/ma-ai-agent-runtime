/**
 * Groq Chat Completions adapter using the native fetch API.
 * Supply a free-tier API key through a secret/environment variable.
 * This module never provisions an account or enables paid billing.
 */
export function createGroqChatAdapter({
  apiKey,
  model,
  fetchImpl = globalThis.fetch,
  baseUrl = "https://api.groq.com/openai/v1",
  timeoutMs = 30000,
  systemPrompt = "You are a specialist worker in the MA AI Workforce. Complete only the assigned task. Do not claim external actions you did not perform."
} = {}) {
  if (typeof apiKey !== "string" || !apiKey.trim()) throw new TypeError("Groq API key is required");
  if (typeof model !== "string" || !model.trim()) throw new TypeError("Groq model is required");
  if (typeof fetchImpl !== "function") throw new TypeError("fetch implementation is required");
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 120000) {
    throw new TypeError("timeoutMs must be between 1000 and 120000");
  }

  return async function execute(task, context = {}) {
    const prompt = typeof task?.prompt === "string"
      ? task.prompt
      : JSON.stringify(task ?? {});
    if (prompt.length > 20000) throw new TypeError("Task prompt exceeds 20000 characters");
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const signal = context.signal
      ? AbortSignal.any([context.signal, timeoutSignal])
      : timeoutSignal;
    const response = await fetchImpl(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json"
      },
      signal,
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: prompt }
        ],
        temperature: 0.2,
        max_tokens: 1200
      })
    });
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 500);
      const error = new Error(`Groq API request failed (${response.status}): ${detail}`);
      error.status = response.status;
      throw error;
    }
    const data = await response.json();
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) throw new Error("Groq returned an empty response");
    return {
      provider: "groq",
      model,
      content: content.trim(),
      usage: data.usage ?? null
    };
  };
}
