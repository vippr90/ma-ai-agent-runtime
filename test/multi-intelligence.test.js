import test from "node:test";
import assert from "node:assert/strict";
import { AIProviderClient, MultiIntelligenceNetwork } from "../src/index.js";

function fakeFetch(text, status = 200) {
  return async (_url, options) => {
    const body = JSON.parse(options.body);
    assert.ok(body.model);
    return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify({ choices: [{ message: { content: text } }] }) };
  };
}

test("OpenAI-compatible adapter normalizes a completion without exposing the API key", async () => {
  let observed;
  const client = new AIProviderClient({
    id: "test", baseUrl: "https://example.invalid/v1", model: "mock-model", apiKey: "secret",
    fetchImpl: async (url, options) => {
      observed = { url, headers: options.headers };
      return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: "hello" } }], usage: { total_tokens: 4 } }) };
    }
  });
  const result = await client.complete({ prompt: "test prompt" });
  assert.equal(result.text, "hello");
  assert.equal(result.provider, "test");
  assert.equal(observed.url, "https://example.invalid/v1/chat/completions");
  assert.equal(observed.headers.authorization, "Bearer secret");
  assert.equal(JSON.stringify(result).includes("secret"), false);
});

test("Ollama adapter uses local chat endpoint and extracts message content", async () => {
  const client = new AIProviderClient({ id: "local", type: "ollama", baseUrl: "http://127.0.0.1:11434", model: "qwen2.5", fetchImpl: async (url) => {
    assert.equal(url, "http://127.0.0.1:11434/api/chat");
    return { ok: true, status: 200, text: async () => JSON.stringify({ message: { content: "local answer" } }) };
  } });
  assert.equal((await client.complete({ prompt: "hello" })).text, "local answer");
});

test("network consults providers concurrently and returns a partial result when one fails", async () => {
  const network = new MultiIntelligenceNetwork()
    .register({ id: "a", baseUrl: "https://a.invalid/v1", model: "a", fetchImpl: fakeFetch("answer A") })
    .register({ id: "b", baseUrl: "https://b.invalid/v1", model: "b", fetchImpl: async () => { throw new Error("offline"); } });
  const result = await network.consult({ prompt: "question", minResponses: 1 });
  assert.equal(result.status, "partial");
  assert.equal(result.succeeded, 1);
  assert.equal(result.responses[0].text, "answer A");
  assert.equal(result.failures[0].provider, "b");
});

test("network enforces minimum successful responses", async () => {
  const network = new MultiIntelligenceNetwork().register({
    id: "offline", baseUrl: "https://offline.invalid/v1", model: "x",
    fetchImpl: async () => { throw new Error("offline"); }
  });
  await assert.rejects(() => network.consult({ prompt: "question" }), error => error.code === "INSUFFICIENT_PROVIDER_RESPONSES");
});

test("duplicate providers and unknown selected providers are rejected", async () => {
  const provider = { id: "one", baseUrl: "https://one.invalid/v1", model: "x", fetchImpl: fakeFetch("ok") };
  const network = new MultiIntelligenceNetwork().register(provider);
  assert.throws(() => network.register(provider), /already registered/);
  await assert.rejects(() => network.consult({ prompt: "x", providers: ["missing"] }), /Unknown provider/);
});

test("Gemini adapter never places its API key in the request URL", async () => {
  let observed;
  const client = new AIProviderClient({
    id: "gemini-test", type: "gemini", baseUrl: "https://generativelanguage.googleapis.com",
    model: "gemini-test-model", apiKey: "sensitive-key",
    fetchImpl: async (url, options) => {
      observed = { url, headers: options.headers };
      return { ok: true, status: 200, text: async () => JSON.stringify({
        candidates: [{ content: { parts: [{ text: "safe response" }] } }]
      }) };
    }
  });
  const result = await client.complete({ prompt: "test" });
  assert.equal(result.text, "safe response");
  assert.equal(observed.url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-test-model:generateContent");
  assert.equal(observed.url.includes("sensitive-key"), false);
  assert.equal(observed.headers["x-goog-api-key"], "sensitive-key");
});

test("selected provider IDs cannot be duplicated to manufacture quorum", async () => {
  let calls = 0;
  const network = new MultiIntelligenceNetwork().register({
    id: "only-one", baseUrl: "https://one.invalid/v1", model: "x",
    fetchImpl: async () => {
      calls += 1;
      return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: "one answer" } }] }) };
    }
  });
  await assert.rejects(
    () => network.consult({ prompt: "question", providers: ["only-one", "only-one"], minResponses: 2 }),
    /duplicate IDs/
  );
  assert.equal(calls, 0);
});

test("successful provider responses remain inspectable when quorum is not met", async () => {
  const network = new MultiIntelligenceNetwork()
    .register({ id: "success", baseUrl: "https://success.invalid/v1", model: "x", fetchImpl: fakeFetch("partial answer") })
    .register({ id: "failure", baseUrl: "https://failure.invalid/v1", model: "x", fetchImpl: async () => { throw new Error("offline"); } });
  await assert.rejects(
    () => network.consult({ prompt: "question", minResponses: 2 }),
    error => {
      assert.equal(error.code, "INSUFFICIENT_PROVIDER_RESPONSES");
      assert.equal(error.requested, 2);
      assert.equal(error.succeeded, 1);
      assert.equal(error.responses[0].text, "partial answer");
      assert.equal(error.failures[0].provider, "failure");
      return true;
    }
  );
});

test("Cloudflare Workers AI adapter extracts OpenAI chat completion content", async () => {
  const client = new AIProviderClient({
    id: "cloudflare-ai-test", type: "cloudflare-workers-ai", model: "@cf/google/gemma-4-26b-a4b-it",
    ai: { run: async () => ({ choices: [{ message: { role: "assistant", content: "MA Core response" }, finish_reason: "stop" }], usage: { total_tokens: 12 } }) }
  });
  const result = await client.complete({ prompt: "test prompt" });
  assert.equal(result.text, "MA Core response");
  assert.equal(result.usage.total_tokens, 12);
});

test("Cloudflare Workers AI adapter supports text blocks and legacy response shape", async () => {
  const blocks = new AIProviderClient({
    id: "cloudflare-blocks-test", type: "cloudflare-workers-ai", model: "@cf/test/model",
    ai: { run: async () => ({ choices: [{ message: { content: [{ type: "text", text: "one" }, { type: "text", text: "two" }] } }] }) }
  });
  assert.equal((await blocks.complete({ prompt: "test" })).text, "one\ntwo");
  const legacy = new AIProviderClient({
    id: "cloudflare-legacy-test", type: "cloudflare-workers-ai", model: "@cf/test/model",
    ai: { run: async () => ({ response: "legacy answer" }) }
  });
  assert.equal((await legacy.complete({ prompt: "test" })).text, "legacy answer");
});
test("GLM-4.7-Flash disables extended thinking for bounded team steps", async () => {
  let observed;
  const client = new AIProviderClient({
    id: "glm-test", type: "cloudflare-workers-ai", model: "@cf/zai-org/glm-4.7-flash",
    ai: { run: async (model, inputs) => { observed = { model, inputs }; return { choices: [{ message: { content: "concise answer" } }] }; } }
  });
  assert.equal((await client.complete({ prompt: "test", maxTokens: 128 })).text, "concise answer");
  assert.deepEqual(observed.inputs.chat_template_kwargs, { enable_thinking: false });
  assert.equal(observed.inputs.max_tokens, 128);
});

test("Other Workers AI models retain their default reasoning settings", async () => {
  let observed;
  const client = new AIProviderClient({
    id: "generic-test", type: "cloudflare-workers-ai", model: "@cf/meta/llama-3.1-8b-instruct",
    ai: { run: async (_model, inputs) => { observed = inputs; return { choices: [{ message: { content: "answer" } }] }; } }
  });
  await client.complete({ prompt: "test" });
  assert.equal(Object.hasOwn(observed, "chat_template_kwargs"), false);
});
test("Gemma 4 disables built-in thinking for bounded team steps", async () => {
  let observed;
  const client = new AIProviderClient({
    id: "gemma-bounded-test", type: "cloudflare-workers-ai", model: "@cf/google/gemma-4-26b-a4b-it",
    ai: { run: async (_model, inputs) => { observed = inputs; return { choices: [{ message: { content: "concise answer" } }] }; } }
  });
  assert.equal((await client.complete({ prompt: "test" })).text, "concise answer");
  assert.deepEqual(observed.chat_template_kwargs, { enable_thinking: false });
});

test("Cloudflare Workers AI native function calls are returned as structured tool calls", async () => {
  let observed;
  const client = new AIProviderClient({
    id: "gemma-tools-test", type: "cloudflare-workers-ai", model: "@cf/google/gemma-4-26b-a4b-it",
    ai: { run: async (_model, inputs) => {
      observed = inputs;
      return { choices: [{ message: { content: "", tool_calls: [{
        id: "call-1", type: "function", function: { name: "mcp_tool_0", arguments: "{\"query\":\"Twilio SMS API\"}" }
      }] } }] };
    } }
  });
  const tools = [{ type: "function", function: { name: "mcp_tool_0", description: "Search docs", parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } } }];
  const result = await client.completeWithTools({ prompt: "Find Twilio SMS docs", tools });
  assert.equal(result.toolCalls.length, 1);
  assert.equal(result.toolCalls[0].name, "mcp_tool_0");
  assert.equal(result.toolCalls[0].arguments, "{\"query\":\"Twilio SMS API\"}");
  assert.deepEqual(observed.tools, tools);
  assert.deepEqual(observed.chat_template_kwargs, { enable_thinking: false });
});

test("native tool calling rejects non-Workers-AI providers and invalid tool catalogs", async () => {
  const client = new AIProviderClient({ id: "generic", baseUrl: "https://example.invalid/v1", model: "x", fetchImpl: fakeFetch("ok") });
  await assert.rejects(() => client.completeWithTools({ prompt: "x", tools: [{ type: "function" }] }), /only for Cloudflare Workers AI/);
  const cf = new AIProviderClient({ id: "cf", type: "cloudflare-workers-ai", model: "@cf/test", ai: { run: async () => ({ choices: [{ message: { content: "ok" } }] }) } });
  await assert.rejects(() => cf.completeWithTools({ prompt: "x", tools: [] }), /1–16/);
});

test("network tool consultation selects one configured Workers AI provider without manufacturing quorum", async () => {
  const calls = [];
  const network = new MultiIntelligenceNetwork()
    .register({ id: "external", baseUrl: "https://external.invalid/v1", model: "x", fetchImpl: fakeFetch("normal") })
    .register({ id: "cf-a", type: "cloudflare-workers-ai", model: "@cf/test/a", ai: { run: async (_model, inputs) => {
      calls.push("cf-a");
      assert.equal(inputs.tools[0].function.name, "mcp_tool_0");
      return { choices: [{ message: { content: "no tool needed" } }] };
    } } })
    .register({ id: "cf-b", type: "cloudflare-workers-ai", model: "@cf/test/b", ai: { run: async () => { calls.push("cf-b"); return { choices: [{ message: { content: "unused" } }] }; } } });
  const result = await network.consultWithTools({ prompt: "question", providers: ["external", "cf-a", "cf-b"], tools: [{ type: "function", function: { name: "mcp_tool_0", description: "tool", parameters: { type: "object" } } }] });
  assert.equal(result.provider, "cf-a");
  assert.deepEqual(calls, ["cf-a"]);
});
