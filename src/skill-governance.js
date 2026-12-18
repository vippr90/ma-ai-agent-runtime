const ROLES = new Set(["supervisor", "researcher", "analyst", "worker"]);
const STATUSES = new Set(["pending", "approved", "quarantined", "suspended", "revoked"]);
const TRANSITIONS = Object.freeze({
  pending: ["approved", "quarantined", "revoked"],
  approved: ["quarantined", "suspended", "revoked"],
  quarantined: ["pending", "revoked"],
  suspended: ["approved", "quarantined", "revoked"],
  revoked: []
});

export function validateSkillManifest(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { valid: false, error: "SKILL_MANIFEST_INVALID" };
  const allowed = ["id", "version", "title", "description", "roles", "sourceUrl", "license", "steps"];
  if (Object.keys(input).some(key => !allowed.includes(key))) return { valid: false, error: "SKILL_MANIFEST_EXTRA_FIELD" };
  const { id, version, title, description, roles, sourceUrl, license, steps } = input;
  if (typeof id !== "string" || !/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*){1,3}$/.test(id) || id.length > 100) return { valid: false, error: "SKILL_ID_INVALID" };
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)) return { valid: false, error: "SKILL_VERSION_INVALID" };
  if (typeof title !== "string" || !title.trim() || title.length > 120 || typeof description !== "string" || !description.trim() || description.length > 500) return { valid: false, error: "SKILL_METADATA_INVALID" };
  if (!Array.isArray(roles) || !roles.length || roles.length > 4 || roles.some(role => !ROLES.has(role)) || new Set(roles).size !== roles.length) return { valid: false, error: "SKILL_ROLES_INVALID" };
  if (typeof sourceUrl !== "string" || !/^https:\/\/(github\.com|www\.github\.com)\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/.*)?$/.test(sourceUrl) || sourceUrl.length > 500) return { valid: false, error: "SKILL_SOURCE_INVALID" };
  if (typeof license !== "string" || !/^[A-Za-z0-9.+-]{2,40}$/.test(license)) return { valid: false, error: "SKILL_LICENSE_REQUIRED" };
  if (!Array.isArray(steps) || steps.length < 1 || steps.length > 5) return { valid: false, error: "SKILL_STEPS_INVALID" };
  const safeTools = new Set(["system.time", "memory.search"]);
  for (const step of steps) {
    if (!step || typeof step !== "object" || Array.isArray(step) ||
      Object.keys(step).some(key => !["tool", "input"].includes(key)) ||
      !safeTools.has(step.tool) || !["empty", "query"].includes(step.input)) {
      return { valid: false, error: "SKILL_STEP_UNSAFE" };
    }
  }
  return { valid: true, manifest: {
    id, version, title: title.trim(), description: description.trim(),
    roles: [...roles].sort(), sourceUrl, license, steps: steps.map(step => ({ tool: step.tool, input: step.input }))
  }};
}

export function validateSkillTransition(current, next, actorRole = "admin") {
  if (actorRole !== "admin" && actorRole !== "supervisor") return { valid: false, error: "SKILL_REVIEW_FORBIDDEN" };
  if (!STATUSES.has(current) || !STATUSES.has(next)) return { valid: false, error: "SKILL_STATUS_INVALID" };
  if (!TRANSITIONS[current].includes(next)) return { valid: false, error: "SKILL_TRANSITION_INVALID" };
  return { valid: true, status: next };
}

export async function hashSkillManifest(manifest) {
  const bytes = new TextEncoder().encode(JSON.stringify(manifest));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}
