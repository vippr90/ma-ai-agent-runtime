/**
 * Host-owned allowlist for capabilities requested by trusted Skills.
 *
 * Skill manifests may request capability labels, but only this host-side map
 * can bind those labels to actual registered tool names.
 */
const ID_RE = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;
const TOOL_RE = /^[a-z][a-z0-9._-]{0,79}$/;

export class SkillCapabilityPolicy {
  #capabilities;

  constructor({ capabilities = {} } = {}) {
    if (!capabilities || typeof capabilities !== "object" || Array.isArray(capabilities)) {
      throw new TypeError("capabilities must be a plain object");
    }
    const snapshot = Object.create(null);
    for (const [capability, tools] of Object.entries(capabilities)) {
      if (!/^[a-z][a-z0-9._-]{0,79}$/.test(capability) ||
          !Array.isArray(tools) || tools.length === 0 ||
          tools.some(tool => typeof tool !== "string" || !TOOL_RE.test(tool)) ||
          new Set(tools).size !== tools.length) {
        throw new TypeError("Invalid host capability mapping: " + capability);
      }
      snapshot[capability] = Object.freeze([...tools]);
    }
    this.#capabilities = Object.freeze(snapshot);
  }

  list() {
    return Object.entries(this.#capabilities).map(([capability, tools]) => ({
      capability, tools: [...tools]
    }));
  }

  authorize({ skill, toolName } = {}) {
    if (!skill || typeof skill !== "object" || Array.isArray(skill)) return false;
    if (typeof skill.id !== "string" || !ID_RE.test(skill.id)) return false;
    if (skill.enabled !== true || skill.trusted !== true) return false;
    if (typeof skill.digest !== "string" || !/^[a-f0-9]{64}$/.test(skill.digest)) return false;
    if (typeof toolName !== "string" || !TOOL_RE.test(toolName)) return false;
    if (!Array.isArray(skill.capabilities) || skill.capabilities.length === 0) return false;

    return skill.capabilities.some(capability =>
      typeof capability === "string" &&
      this.#capabilities[capability]?.includes(toolName) === true
    );
  }

  assertAllowed(context) {
    if (!this.authorize(context)) {
      throw new Error("Skill capability denied: host allowlist does not grant this tool");
    }
    return true;
  }
}

/**
 * Build the AgentRuntime authorizeTool callback. Registry loading rechecks
 * trust, enablement, package digest and static evaluation for every call.
 */
export function createSkillToolAuthorizer({ registry, policy } = {}) {
  if (!registry || typeof registry.loadEnabled !== "function") {
    throw new TypeError("a cloud Skill Registry is required");
  }
  if (!(policy instanceof SkillCapabilityPolicy)) {
    throw new TypeError("a SkillCapabilityPolicy is required");
  }
  return async ({ skillId, toolName } = {}) => {
    if (typeof skillId !== "string" || !ID_RE.test(skillId)) return false;
    try {
      const loaded = await registry.loadEnabled(skillId, { maxEntryBytes: 8192 });
      return policy.authorize({
        skill: {
          id: loaded.id,
          digest: loaded.digest,
          enabled: true,
          trusted: true,
          capabilities: loaded.capabilities
        },
        toolName
      });
    } catch {
      return false;
    }
  };
}
