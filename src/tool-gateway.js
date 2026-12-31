import { validateToolInput } from "./tool-registry.js";

export const TOOL_CATALOG = Object.freeze({
  "system.time": Object.freeze({
    description: "Return the current UTC timestamp.",
    roles: ["supervisor", "researcher", "analyst", "worker"],
    inputSchema: Object.freeze({ type: "object", additionalProperties: false })
  }),
  "memory.search": Object.freeze({
    description: "Search recent MA memory entries by keyword. Read-only; returns at most 10 matches.",
    roles: ["supervisor", "researcher", "analyst"],
    inputSchema: Object.freeze({
      type: "object",
      required: ["query"],
      additionalProperties: false,
      properties: {
        query: { type: "string", minLength: 2, maxLength: 120 }
      }
    })
  })
});

export function validateToolCall(role, toolName, input) {
  if (typeof role !== "string" || !["supervisor", "researcher", "analyst", "worker"].includes(role)) {
    return { valid: false, error: "AGENT_ROLE_INVALID" };
  }
  const tool = TOOL_CATALOG[toolName];
  if (!tool) return { valid: false, error: "TOOL_NOT_FOUND" };
  if (!tool.roles.includes(role)) return { valid: false, error: "TOOL_FORBIDDEN" };
  if (input === undefined || input === null) input = {};
  if (typeof input !== "object" || Array.isArray(input)) return { valid: false, error: "TOOL_INPUT_INVALID" };

  const normalized = toolName === "memory.search" && typeof input.query === "string"
    ? { ...input, query: input.query.trim() }
    : input;
  const validation = validateToolInput(tool.inputSchema, normalized);
  if (!validation.valid) return { valid: false, error: "TOOL_INPUT_INVALID" };
  return { valid: true, tool: toolName, input: normalized };
}

export function listToolsForRole(role) {
  return Object.entries(TOOL_CATALOG)
    .filter(([, tool]) => tool.roles.includes(role))
    .map(([name, tool]) => ({ name, description: tool.description }));
}
