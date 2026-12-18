export const TOOL_CATALOG = Object.freeze({
  "system.time": Object.freeze({
    description: "Return the current UTC timestamp.",
    roles: ["supervisor", "researcher", "analyst", "worker"],
    input: "empty"
  }),
  "memory.search": Object.freeze({
    description: "Search recent MA memory entries by keyword. Read-only; returns at most 10 matches.",
    roles: ["supervisor", "researcher", "analyst"],
    input: "query"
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
  const keys = Object.keys(input);
  if (tool.input === "empty" && keys.length) return { valid: false, error: "TOOL_INPUT_INVALID" };
  if (tool.input === "query") {
    if (keys.some(key => key !== "query") || typeof input.query !== "string") {
      return { valid: false, error: "TOOL_INPUT_INVALID" };
    }
    const query = input.query.trim();
    if (query.length < 2 || query.length > 120) return { valid: false, error: "TOOL_INPUT_INVALID" };
    return { valid: true, tool: toolName, input: { query } };
  }
  return { valid: true, tool: toolName, input: {} };
}

export function listToolsForRole(role) {
  return Object.entries(TOOL_CATALOG)
    .filter(([, tool]) => tool.roles.includes(role))
    .map(([name, tool]) => ({ name, description: tool.description }));
}
