import { AgentWorkforce } from "../../src/agent-workforce.js";
import { D1AgentStore } from "../../src/d1-agent-store.js";
import { D1TaskQueue } from "../../src/d1-task-queue.js";
import { CloudSkillRegistry } from "ma-ai-skill-registry/cloud";
import { R2SkillStorage } from "ma-ai-skill-registry/r2-storage";
import { createGroqChatAdapter } from "../../src/groq-adapter.js";
import { createJsonReviewAdapter } from "../../src/review-adapter.js";
import { D1SkillSecurityStore } from "../../src/d1-skill-security-store.js";
import { WorkerCapabilityPolicy, SkillIsolationMonitor, createWorkerSkillAuthorizer, createWorkerAgentRuntime } from "../../src/worker-security.js";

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

async function buildSkillContext(registry, ids, worker, securityStore, workerPolicy, monitor) {
  if (!Array.isArray(ids) || ids.length === 0) return "";
  if (!registry) throw new Error("Skill Registry storage is unavailable; refusing to run a task with Skills");
  const loaded = [];
  for (const id of ids) {
    if (await securityStore.isBlocked(id)) throw new Error("Skill is revoked or quarantined: " + id);
    let skill;
    try {
      skill = await registry.loadEnabled(id, { maxEntryBytes: 8192 });
    } catch (error) {
      const message = String(error?.message ?? error);
      const critical = /integrity|digest|manifest does not match|tamper|static evaluation/i.test(message);
      await monitor.recordViolation({ skillId: id, worker, severity: critical ? "critical" : "policy", reason: message });
      throw error;
    }
    const roleCapabilities = new Set(workerPolicy.permissionsFor(worker));
    const forbidden = skill.capabilities.filter(capability => !roleCapabilities.has(capability));
    if (forbidden.length) {
      await monitor.recordViolation({
        skillId: id, worker, severity: "policy",
        reason: "Skill declares capabilities outside this Worker role: " + forbidden.join(", ")
      });
      throw new Error("Skill requests capabilities not granted to Worker role " + worker);
    }
    loaded.push(skill);
  }
  const context = loaded.map(skill =>
    `--- SKILL ${skill.id} v${skill.version} (SHA-256 ${skill.digest}; evaluation: ${skill.evaluation}) ---\n${skill.content}`
  ).join("\n\n");
  if (context.length > 16000) throw new Error("Combined Skill context exceeds the runtime limit");
  return context;
}

export async function createCloudWorkforce(env) {
  if (!env?.DB || !env.GROQ_API_KEY) throw new TypeError("D1 binding and Groq API secret are required");
  const store = new D1AgentStore(env.DB);
  const queue = new D1TaskQueue(env.DB);
  const skillRegistry = env.MA_SKILL_REGISTRY_ENABLED === "true" && env.SKILLS
    ? new CloudSkillRegistry(new R2SkillStorage(env.SKILLS))
    : null;
  const securityStore = new D1SkillSecurityStore(env.DB);
  const workerPolicy = new WorkerCapabilityPolicy();
  const skillSecurity = new SkillIsolationMonitor({
    threshold: 3,
    windowMs: 10 * 60 * 1000,
    quarantine: async (skillId, event) => {
      await securityStore.quarantine(skillId, event.reason);
      if (skillRegistry) await skillRegistry.disable(skillId);
    },
    onEvent: event => securityStore.recordEvent(event),
    countRecent: (skillId, since) => securityStore.countRecentEvents(skillId, since)
  });
  const runtimeRegistry = skillRegistry ?? { loadEnabled: async () => { throw new Error("Skill Registry is disabled"); } };
  const authorizeSkillTool = createWorkerSkillAuthorizer({
    registry: runtimeRegistry, securityStore, workerPolicy, monitor: skillSecurity
  });
  const createAgentRuntime = ({ workerRole, ...runtimeOptions } = {}) => {
    if (!ROLES.some(role => role.name === workerRole)) throw new TypeError("Unknown Worker role");
    return createWorkerAgentRuntime({
      ...runtimeOptions, workerRole, registry: runtimeRegistry,
      securityStore, workerPolicy, monitor: skillSecurity
    });
  };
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
    const execute = createGroqChatAdapter({
      apiKey: env.GROQ_API_KEY,
      model,
      systemPrompt: role.systemPrompt
    });
    await workforce.register({
      name: role.name,
      role: role.role,
      provider: "groq",
      model,
      maxConcurrent: 1,
      execute: async (task, context) => {
        const skillContext = await buildSkillContext(
          skillRegistry, task?.skillIds, role.name, securityStore, workerPolicy, skillSecurity
        );
        return execute({ ...task, skillContext }, {
          ...context, workerRole: role.name,
          workerCapabilities: workerPolicy.permissionsFor(role.name)
        });
      }
    });
  }
  return { store, queue, workforce, securityStore, workerPolicy, skillSecurity, authorizeSkillTool, createAgentRuntime };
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
  const skillIds = body.skillIds === undefined ? [] : body.skillIds;
  if (!Array.isArray(skillIds) || skillIds.length > 5 ||
      skillIds.some(id => typeof id !== "string" || !/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(id)) ||
      new Set(skillIds).size !== skillIds.length) {
    return { error: "skillIds must contain at most five unique valid Skill IDs" };
  }
  const rawKey = idempotencyHeader || body.idempotency_key || "";
  if (typeof rawKey !== "string" || rawKey.length > 128 || (rawKey && !/^[A-Za-z0-9._:-]{8,128}$/.test(rawKey))) {
    return { error: "idempotency_key must be 8-128 safe characters" };
  }
  return { value: { worker, task: { prompt, skillIds }, idempotencyKey: rawKey || null } };
}
