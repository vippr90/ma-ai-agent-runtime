export const CREDENTIAL_SCOPES = Object.freeze([
  "ai:consult",
  "ai:providers:read",
  "tools:invoke",
  "skills:run",
  "memory:read",
  "memory:write",
  "tasks:dispatch",
  "tasks:read"
]);

export const AGENT_ROLE_SCOPES = Object.freeze({
  supervisor: Object.freeze(["ai:consult", "ai:providers:read", "tools:invoke", "skills:run", "memory:read", "memory:write", "tasks:dispatch", "tasks:read"]),
  researcher: Object.freeze(["ai:consult", "ai:providers:read", "tools:invoke", "skills:run", "memory:read", "memory:write"]),
  analyst: Object.freeze(["ai:consult", "tools:invoke", "skills:run", "memory:read"]),
  worker: Object.freeze(["ai:consult", "tools:invoke", "skills:run"])
});

/**
 * Return only grants that remain within the agent role's permission ceiling.
 * Malformed persisted data and unknown roles fail closed to no permissions.
 */
export function resolveAgentScopes(role, grantedScopes) {
  const ceiling = AGENT_ROLE_SCOPES[role];
  if (!ceiling || !Array.isArray(grantedScopes)) return [];
  const granted = new Set(grantedScopes.filter(scope => typeof scope === "string"));
  return ceiling.filter(scope => granted.has(scope));
}
