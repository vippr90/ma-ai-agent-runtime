import { validateToolCall } from "./tool-gateway.js";

const SKILLS = Object.freeze({
  "memory.recall": Object.freeze({
    id: "memory.recall",
    version: "1.0.0",
    title: "Memory Recall",
    description: "Find recent MA memory entries matching a keyword.",
    roles: ["supervisor", "researcher", "analyst"],
    input: "query",
    steps: [{ tool: "memory.search", input: "query" }]
  }),
  "system.clock-check": Object.freeze({
    id: "system.clock-check",
    version: "1.0.0",
    title: "System Clock Check",
    description: "Return the current UTC timestamp.",
    roles: ["supervisor", "researcher", "analyst", "worker"],
    input: "empty",
    steps: [{ tool: "system.time", input: "empty" }]
  }),
  "context.snapshot": Object.freeze({
    id: "context.snapshot",
    version: "1.0.0",
    title: "Context Snapshot",
    description: "Combine a bounded memory lookup with the current UTC timestamp.",
    roles: ["supervisor", "researcher", "analyst"],
    input: "query",
    steps: [
      { tool: "memory.search", input: "query" },
      { tool: "system.time", input: "empty" }
    ]
  })
});

export function getBuiltinSkillManifest(skillId) {
  return SKILLS[skillId] || null;
}

export function listSkillsForRole(role) {
  return Object.values(SKILLS)
    .filter(skill => skill.roles.includes(role))
    .map(({ id, version, title, description, steps }) => ({
      id, version, title, description, stepCount: steps.length
    }));
}

export function validateSkillRun(role, skillId, input) {
  if (typeof role !== "string" || !["supervisor", "researcher", "analyst", "worker"].includes(role)) {
    return { valid: false, error: "AGENT_ROLE_INVALID" };
  }
  const skill = SKILLS[skillId];
  if (!skill) return { valid: false, error: "SKILL_NOT_FOUND" };
  if (!skill.roles.includes(role)) return { valid: false, error: "SKILL_FORBIDDEN" };
  if (input === undefined || input === null) input = {};
  if (typeof input !== "object" || Array.isArray(input)) return { valid: false, error: "SKILL_INPUT_INVALID" };
  const keys = Object.keys(input);
  let normalizedInput = {};
  if (skill.input === "empty") {
    if (keys.length) return { valid: false, error: "SKILL_INPUT_INVALID" };
  } else {
    if (keys.some(key => key !== "query") || typeof input.query !== "string") {
      return { valid: false, error: "SKILL_INPUT_INVALID" };
    }
    const query = input.query.trim();
    if (query.length < 2 || query.length > 120) return { valid: false, error: "SKILL_INPUT_INVALID" };
    normalizedInput = { query };
  }
  const plan = skill.steps.map(step => ({
    tool: step.tool,
    input: step.input === "query" ? { query: normalizedInput.query } : {}
  }));
  for (const step of plan) {
    const checked = validateToolCall(role, step.tool, step.input);
    if (!checked.valid) return { valid: false, error: "SKILL_POLICY_INVALID" };
  }
  return {
    valid: true,
    skill: { id: skill.id, version: skill.version, title: skill.title },
    plan
  };
}
