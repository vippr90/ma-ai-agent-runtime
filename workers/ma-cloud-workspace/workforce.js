import { AgentWorkforce } from "../../src/agent-workforce.js";
import { D1AgentStore } from "../../src/d1-agent-store.js";
import { D1TaskQueue } from "../../src/d1-task-queue.js";
import { createGroqChatAdapter } from "../../src/groq-adapter.js";
import { createJsonReviewAdapter } from "../../src/review-adapter.js";

const ROLES = [
  {
    name: "research",
    role: "Research, source evaluation and synthesis",
    modelKey: "MA_RESEARCH_MODEL",
    systemPrompt: "You are MA Research Agent. Research and synthesize carefully. Separate verified facts, uncertainty, and hypotheses. Never invent sources or claim you browsed unless evidence is provided."
  },
  {
    name: "data",
    role: "Data extraction, structuring and analysis",
    modelKey: "MA_DATA_MODEL",
    systemPrompt: "You are MA Data Agent. Extract and analyze only the supplied data. Show assumptions, calculations, missing fields, and uncertainty. Never fabricate measurements."
  },
  {
    name: "clerk",
    role: "Task preparation, formatting and routine administration",
    modelKey: "MA_CLERK_MODEL",
    systemPrompt: "You are MA Clerk Agent. Organize, classify, format and summarize routine work. Preserve all important details and clearly flag missing information."
  }
];

export async function createCloudWorkforce(env) {
  if (!env?.DB || !env.GROQ_API_KEY) throw new TypeError("D1 binding and Groq API secret are required");
  const store = new D1AgentStore(env.DB);
  const queue = new D1TaskQueue(env.DB);
  const defaultModel = "openai/gpt-oss-20b";
  const checkerModel = env.MA_CHECKER_MODEL || defaultModel;
  const checkerExecute = createGroqChatAdapter({
    apiKey: env.GROQ_API_KEY,
    model: checkerModel,
    systemPrompt: "You are MA Checker Agent. Independently audit the worker output against the exact task and supplied evidence. Reject unsupported claims, missing requirements, contradictions, and invented facts. Return only JSON with boolean approved and concise notes."
  });
  const workforce = new AgentWorkforce({
    maxConcurrent: 3,
    store,
    reviewer: createJsonReviewAdapter({ execute: checkerExecute, store, model: checkerModel })
  });

  for (const role of ROLES) {
    const model = env[role.modelKey] || defaultModel;
    await workforce.register({
      name: role.name,
      role: role.role,
      provider: "groq",
      model,
      maxConcurrent: 1,
      execute: createGroqChatAdapter({
        apiKey: env.GROQ_API_KEY,
        model,
        systemPrompt: role.systemPrompt
      })
    });
  }
  return { store, queue, workforce };
}

export function normalizeWorkforceTask(body, idempotencyHeader = "") {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { error: "Request body must be a JSON object" };
  }
  const worker = typeof body.worker === "string" ? body.worker.trim() : "";
  if (!ROLES.some((role) => role.name === worker)) {
    return { error: "worker must be one of: research, data, clerk" };
  }
  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt) return { error: "prompt is required" };
  if (prompt.length > 20000) return { error: "prompt exceeds 20000 characters" };
  const rawKey = idempotencyHeader || body.idempotency_key || "";
  if (typeof rawKey !== "string" || rawKey.length > 128 || (rawKey && !/^[A-Za-z0-9._:-]{8,128}$/.test(rawKey))) {
    return { error: "idempotency_key must be 8-128 safe characters" };
  }
  return { value: { worker, task: { prompt }, idempotencyKey: rawKey || null } };
}
