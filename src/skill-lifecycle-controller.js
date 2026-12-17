const ID_RE = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;
const DIGEST_RE = /^[a-f0-9]{64}$/;

/**
 * Single orchestration boundary for Skill trust, integrity, permissions and
 * security state. The Registry remains the source of package/trust metadata;
 * the security store remains the durable source of revocation/quarantine.
 * This controller never executes Skill instructions.
 */
export class SkillLifecycleController {
  constructor({ registry, securityStore, workerPolicy, monitor } = {}) {
    if (!registry || typeof registry.loadEnabled !== "function") {
      throw new TypeError("A Skill Registry with loadEnabled() is required");
    }
    if (!securityStore || typeof securityStore.isBlocked !== "function") {
      throw new TypeError("A Skill security store with isBlocked() is required");
    }
    if (!workerPolicy || typeof workerPolicy.authorize !== "function") {
      throw new TypeError("A Worker capability policy is required");
    }
    if (!monitor || typeof monitor.recordViolation !== "function" ||
        typeof monitor.assertActive !== "function") {
      throw new TypeError("A Skill isolation monitor is required");
    }
    this.registry = registry;
    this.securityStore = securityStore;
    this.workerPolicy = workerPolicy;
    this.monitor = monitor;
  }

  async authorize({ skillId, toolName, workerRole } = {}) {
    if (!ID_RE.test(String(skillId ?? "")) || !ID_RE.test(String(workerRole ?? "")) ||
        typeof toolName !== "string") return false;
    try {
      if (await this.securityStore.isBlocked(skillId) !== false) return false;
      await this.monitor.assertActive(skillId);
      const loaded = await this.registry.loadEnabled(skillId, { maxEntryBytes: 8192 });
      // Recheck durable deny state after package loading to close the common
      // revoke/quarantine race while the Registry is resolving the Skill.
      if (await this.securityStore.isBlocked(skillId) !== false) return false;
      await this.monitor.assertActive(skillId);
      const authorized = this.workerPolicy.authorize({
        worker: workerRole,
        skill: {
          id: loaded.id, digest: loaded.digest, enabled: loaded.enabled,
          trusted: loaded.trusted, capabilities: loaded.capabilities
        },
        toolName
      }) === true;
      if (!authorized) {
        await this.monitor.recordViolation({
          skillId, worker: workerRole, severity: "policy",
          reason: "Worker role attempted an ungranted Skill capability or tool"
        });
      }
      return authorized;
    } catch (error) {
      const message = String(error?.message ?? error);
      const critical = /integrity|digest|manifest does not match|tamper|static evaluation/i.test(message);
      try {
        await this.monitor.recordViolation({
          skillId, worker: workerRole, severity: critical ? "critical" : "policy",
          reason: message
        });
      } catch { /* authorization remains denied even if monitoring is unavailable */ }
      return false;
    }
  }

  async assertExecutionAllowed({ skillId } = {}) {
    if (!ID_RE.test(String(skillId ?? ""))) return false;
    try {
      // Lightweight last-moment check: do not reload or re-parse the Skill.
      // Durable security state is authoritative across Worker isolates.
      if (await this.securityStore.isBlocked(skillId) !== false) return false;
      await this.monitor.assertActive(skillId);
      return true;
    } catch {
      // Any unavailable or malformed security signal fails closed.
      return false;
    }
  }

  async enable(skillId, { trust = false, expectedDigest, acceptFindings = false } = {}) {
    if (!ID_RE.test(String(skillId ?? ""))) throw new TypeError("valid skillId is required");
    if (typeof this.registry.verify !== "function" || typeof this.registry.enable !== "function") throw new TypeError("Registry does not support trusted enablement");
    if (trust !== true) throw new Error("Explicit human trust confirmation is required");
    if (!DIGEST_RE.test(expectedDigest ?? "")) throw new TypeError("Reviewed SHA-256 expectedDigest is required");
    if (await this.securityStore.isBlocked(skillId) !== false) {
      throw new Error("Skill is blocked or security state is unavailable; explicit security review is required first");
    }
    const integrity = await this.registry.verify(skillId);
    if (!integrity.valid || integrity.actual !== expectedDigest) {
      throw new Error("Skill integrity verification failed; refusing to enable");
    }
    return this.registry.enable(skillId, { trust: true, expectedDigest, acceptFindings });
  }

  async quarantine(skillId, reason = "Security review required") {
    if (!ID_RE.test(String(skillId ?? ""))) throw new TypeError("valid skillId is required");
    if (typeof this.securityStore.quarantine !== "function") throw new TypeError("Security store does not support quarantine");
    // Persist the deny state first: failure to disable the catalogue must not
    // leave a Skill authorized by the runtime.
    const security = await this.securityStore.quarantine(skillId, reason);
    let registryDisabled = false;
    try { await this.registry.disable(skillId); registryDisabled = true; } catch { /* persistent deny state remains authoritative */ }
    return Object.freeze({ skillId, status: "quarantined", registryDisabled, security });
  }

  async revoke(skillId, reason = "Manually revoked") {
    if (!ID_RE.test(String(skillId ?? ""))) throw new TypeError("valid skillId is required");
    if (typeof this.securityStore.revoke !== "function") throw new TypeError("Security store does not support revocation");
    const security = await this.securityStore.revoke(skillId, reason);
    let registryDisabled = false;
    try { await this.registry.disable(skillId); registryDisabled = true; } catch { /* persistent deny state remains authoritative */ }
    return Object.freeze({ skillId, status: "revoked", registryDisabled, security });
  }

  async restoreAfterReview(skillId, { reviewed = false } = {}) {
    if (!ID_RE.test(String(skillId ?? "")) || reviewed !== true) {
      throw new Error("Explicit human security review is required");
    }
    if (typeof this.registry.verify !== "function" || typeof this.registry.evaluate !== "function" ||
        typeof this.securityStore.clearAfterReview !== "function") throw new TypeError("Registry or security store does not support reviewed restoration");
    if (typeof this.securityStore.get !== "function") {
      throw new TypeError("Security store must support versioned state reads for guarded restoration");
    }
    // Capture the state generation before review work. Any concurrent
    // quarantine/revoke increments it, so the final clear uses compare-and-swap.
    const priorState = await this.securityStore.get(skillId);
    if (!priorState || !["quarantined", "revoked"].includes(priorState.status) ||
        !Number.isSafeInteger(priorState.revision) || priorState.revision < 0) {
      throw new Error("Skill is not in a valid blocked state for reviewed restoration");
    }
    const integrity = await this.registry.verify(skillId);
    if (!integrity.valid) throw new Error("Skill integrity verification failed; restore is blocked");
    const evaluation = await this.registry.evaluate(skillId);
    if (evaluation.verdict === "blocked") throw new Error("Static security evaluation blocks restoration");
    const security = await this.securityStore.clearAfterReview(skillId, {
      reviewed: true, expectedRevision: priorState.revision
    });
    // Deliberately do not enable or trust the Skill. A separate explicit
    // enable call with the reviewed digest is still required.
    return Object.freeze({
      skillId, status: "restored-disabled", digest: integrity.actual,
      evaluation: evaluation.verdict, enabled: false, security
    });
  }
}
