import { AgentRuntime } from "./agent-runtime.js";

const ID_RE = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;
const TOOL_RE = /^[a-z][a-z0-9._-]{0,79}$/;

export const WORKER_ROLE_CAPABILITIES = Object.freeze({
  research: Object.freeze(["research.read", "sources.verify", "web.search"]),
  data: Object.freeze(["data.read", "data.transform"]),
  clerk: Object.freeze(["text.format", "task.organize"])
});

/**
 * Role permissions are a second boundary after the Skill capability allowlist.
 * The host maps capability labels to exact registered tool names. No mapping
 * means no executable tool grant.
 */
export class WorkerCapabilityPolicy {
  #roles;
  #capabilityTools;

  constructor({ roleCapabilities = WORKER_ROLE_CAPABILITIES, capabilityTools = {} } = {}) {
    if (!roleCapabilities || typeof roleCapabilities !== "object" || Array.isArray(roleCapabilities) ||
        !capabilityTools || typeof capabilityTools !== "object" || Array.isArray(capabilityTools)) {
      throw new TypeError("roleCapabilities and capabilityTools must be objects");
    }
    const roles = Object.create(null);
    for (const [role, capabilities] of Object.entries(roleCapabilities)) {
      if (!ID_RE.test(role) || !Array.isArray(capabilities) ||
          capabilities.some(value => typeof value !== "string" || !/^[a-z][a-z0-9._-]{0,79}$/.test(value)) ||
          new Set(capabilities).size !== capabilities.length) {
        throw new TypeError("Invalid worker role capability list: " + role);
      }
      roles[role] = Object.freeze([...capabilities]);
    }
    const mappings = Object.create(null);
    for (const [capability, tools] of Object.entries(capabilityTools)) {
      if (!/^[a-z][a-z0-9._-]{0,79}$/.test(capability) || !Array.isArray(tools) ||
          tools.length === 0 || tools.some(name => typeof name !== "string" || !TOOL_RE.test(name)) ||
          new Set(tools).size !== tools.length) {
        throw new TypeError("Invalid capability tool mapping: " + capability);
      }
      mappings[capability] = Object.freeze([...tools]);
    }
    this.#roles = Object.freeze(roles);
    this.#capabilityTools = Object.freeze(mappings);
  }

  hasRole(worker) {
    return Object.hasOwn(this.#roles, worker);
  }

  permissionsFor(worker) {
    const capabilities = this.#roles[worker];
    return capabilities ? [...capabilities] : [];
  }

  authorize({ worker, skill, toolName } = {}) {
    if (!Object.hasOwn(this.#roles, worker)) return false;
    if (!skill || skill.enabled !== true || skill.trusted !== true ||
        typeof skill.id !== "string" || !ID_RE.test(skill.id) ||
        typeof skill.digest !== "string" || !/^[a-f0-9]{64}$/.test(skill.digest) ||
        !Array.isArray(skill.capabilities) || typeof toolName !== "string" || !TOOL_RE.test(toolName)) {
      return false;
    }
    const allowed = new Set(this.#roles[worker]);
    return skill.capabilities.some(capability =>
      allowed.has(capability) && this.#capabilityTools[capability]?.includes(toolName) === true
    );
  }
}

/**
 * Quarantines a Skill after repeated policy violations. Critical integrity or
 * tampering signals quarantine immediately. The callback must persist revocation.
 */
export class SkillIsolationMonitor {
  #events = new Map();
  #quarantined = new Set();

  constructor({ quarantine, onEvent = () => {}, countRecent = null, threshold = 3, windowMs = 600000, clock = () => Date.now() } = {}) {
    if (typeof quarantine !== "function") throw new TypeError("quarantine callback is required");
    if (typeof onEvent !== "function") throw new TypeError("onEvent must be a function");
    if (countRecent !== null && typeof countRecent !== "function") throw new TypeError("countRecent must be a function");
    if (!Number.isInteger(threshold) || threshold < 1 || threshold > 20) throw new TypeError("threshold must be 1-20");
    if (!Number.isInteger(windowMs) || windowMs < 1000) throw new TypeError("windowMs must be at least 1000");
    this.quarantine = quarantine;
    this.onEvent = onEvent;
    this.countRecent = countRecent;
    this.threshold = threshold;
    this.windowMs = windowMs;
    this.clock = clock;
  }

  isQuarantined(skillId) {
    return this.#quarantined.has(skillId);
  }

  async recordViolation({ skillId, worker, reason, severity = "policy" } = {}) {
    if (typeof skillId !== "string" || !ID_RE.test(skillId)) throw new TypeError("valid skillId is required");
    const event = Object.freeze({
      skillId, worker: typeof worker === "string" ? worker : "unknown",
      reason: String(reason ?? "unspecified").slice(0, 300),
      severity, timestamp: new Date(this.clock()).toISOString()
    });
    try { await this.onEvent(event); } catch {}
    if (this.#quarantined.has(skillId)) return { quarantined: true, alreadyQuarantined: true };
    const now = this.clock();
    const recent = (this.#events.get(skillId) ?? []).filter(time => now - time <= this.windowMs);
    recent.push(now);
    this.#events.set(skillId, recent);
    const critical = severity === "critical";
    let violationCount = recent.length;
    if (this.countRecent) {
      try { violationCount = await this.countRecent(skillId, new Date(now - this.windowMs).toISOString()); }
      catch { /* retain isolate-local count if the persistent counter is temporarily unavailable */ }
    }
    if (!critical && violationCount < this.threshold) {
      return { quarantined: false, violations: violationCount, threshold: this.threshold };
    }
    // Local quarantine happens before I/O, so this isolate immediately stops reuse.
    this.#quarantined.add(skillId);
    let revoked = false;
    try {
      await this.quarantine(skillId, event);
      revoked = true;
    } catch (error) {
      return { quarantined: true, revoked: false, error: String(error?.message ?? error).slice(0, 300) };
    }
    return { quarantined: true, revoked, violations: violationCount };
  }

  async assertActive(skillId) {
    if (this.isQuarantined(skillId)) throw new Error("Skill is quarantined for security review: " + skillId);
  }
}


export function createWorkerSkillAuthorizer({ registry, securityStore, workerPolicy, monitor } = {}) {
  if (!registry || typeof registry.loadEnabled !== "function") throw new TypeError("Skill Registry is required");
  if (!securityStore || typeof securityStore.isBlocked !== "function") throw new TypeError("persistent Skill security store is required");
  if (!(workerPolicy instanceof WorkerCapabilityPolicy)) throw new TypeError("WorkerCapabilityPolicy is required");
  if (!monitor || typeof monitor.recordViolation !== "function" || typeof monitor.assertActive !== "function") {
    throw new TypeError("SkillIsolationMonitor is required");
  }
  return async ({ skillId, toolName, workerRole } = {}) => {
    if (!ID_RE.test(String(skillId ?? "")) || !ID_RE.test(String(workerRole ?? ""))) return false;
    try {
      if (await securityStore.isBlocked(skillId)) return false;
      await monitor.assertActive(skillId);
      const loaded = await registry.loadEnabled(skillId, { maxEntryBytes: 8192 });
      const authorized = workerPolicy.authorize({
        worker: workerRole,
        skill: {
          id: loaded.id, digest: loaded.digest, enabled: loaded.enabled,
          trusted: loaded.trusted, capabilities: loaded.capabilities
        },
        toolName
      });
      if (!authorized) {
        await monitor.recordViolation({
          skillId, worker: workerRole, severity: "policy",
          reason: "Worker role attempted an ungranted Skill capability or tool"
        });
      }
      return authorized;
    } catch (error) {
      const message = String(error?.message ?? error);
      const critical = /integrity|digest|manifest does not match|tamper|static evaluation/i.test(message);
      await monitor.recordViolation({
        skillId, worker: workerRole, severity: critical ? "critical" : "policy",
        reason: message
      });
      return false;
    }
  };
}


/** Construct a role-bound AgentRuntime; callers cannot omit the role authorizer. */
export function createWorkerAgentRuntime({
  workerRole, tools, policy, registry, securityStore, workerPolicy, monitor, ...runtimeOptions
} = {}) {
  if (!ID_RE.test(String(workerRole ?? ""))) throw new TypeError("A valid Worker role is required");
  if (!(workerPolicy instanceof WorkerCapabilityPolicy) || !workerPolicy.hasRole(workerRole)) {
    throw new TypeError("Worker role is not present in the host permission policy");
  }
  if (!tools || !policy) throw new TypeError("ToolRegistry and PolicyEngine are required");
  const authorizeTool = createWorkerSkillAuthorizer({ registry, securityStore, workerPolicy, monitor });
  return new AgentRuntime({
    ...runtimeOptions, tools, policy, workerRole, authorizeTool
  });
}
