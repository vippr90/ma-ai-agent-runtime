const validId = value => typeof value === "string" && /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(value);

export class D1SkillSecurityStore {
  constructor(db) {
    if (!db || typeof db.prepare !== "function") throw new TypeError("A D1 binding is required");
    this.db = db;
  }

  async isBlocked(skillId) {
    if (!validId(skillId)) return true;
    const row = await this.db.prepare(
      "SELECT status FROM skill_security_state WHERE skill_id=?"
    ).bind(skillId).first();
    // Only an explicit active record is eligible. Unknown/corrupt states
    // fail closed instead of accidentally granting a Skill another chance.
    return row ? row.status !== "active" : false;
  }

  async get(skillId) {
    if (!validId(skillId)) throw new TypeError("valid skillId is required");
    const row = await this.db.prepare(
      "SELECT skill_id, status, reason, updated_at, quarantined_at FROM skill_security_state WHERE skill_id=?"
    ).bind(skillId).first();
    return row ? {
      skillId: row.skill_id, status: row.status, reason: row.reason,
      updatedAt: row.updated_at, quarantinedAt: row.quarantined_at
    } : { skillId, status: "active", reason: "", updatedAt: null, quarantinedAt: null };
  }

  async countRecentEvents(skillId, since) {
    if (!validId(skillId) || typeof since !== "string" || !Number.isFinite(Date.parse(since))) {
      throw new TypeError("valid skillId and since timestamp are required");
    }
    const row = await this.db.prepare(
      "SELECT COUNT(*) AS count FROM skill_security_events WHERE skill_id=? AND created_at>=?"
    ).bind(skillId, since).first();
    return Number(row?.count ?? 0);
  }

  async recordEvent({ skillId, worker = "unknown", severity = "policy", reason = "" } = {}) {
    if (!validId(skillId)) throw new TypeError("valid skillId is required");
    if (!["policy", "critical"].includes(severity)) throw new TypeError("invalid severity");
    const eventId = crypto.randomUUID();
    await this.db.prepare(
      "INSERT INTO skill_security_events (event_id, skill_id, worker_id, severity, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)"
    ).bind(eventId, skillId, String(worker).slice(0, 80), severity, String(reason).slice(0, 300), new Date().toISOString()).run();
    return eventId;
  }

  async quarantine(skillId, reason = "Repeated security policy violations") {
    if (!validId(skillId)) throw new TypeError("valid skillId is required");
    const timestamp = new Date().toISOString();
    await this.db.prepare(`INSERT INTO skill_security_state
      (skill_id, status, reason, updated_at, quarantined_at)
      VALUES (?, 'quarantined', ?, ?, ?)
      ON CONFLICT(skill_id) DO UPDATE SET
        status=CASE WHEN skill_security_state.status='revoked' THEN 'revoked' ELSE 'quarantined' END,
        reason=CASE WHEN skill_security_state.status='revoked' THEN skill_security_state.reason ELSE excluded.reason END,
        updated_at=excluded.updated_at,
        quarantined_at=COALESCE(skill_security_state.quarantined_at, excluded.quarantined_at)`)
      .bind(skillId, String(reason).slice(0, 500), timestamp, timestamp).run();
    return this.get(skillId);
  }

  async revoke(skillId, reason = "Manually revoked") {
    if (!validId(skillId)) throw new TypeError("valid skillId is required");
    const timestamp = new Date().toISOString();
    await this.db.prepare(`INSERT INTO skill_security_state
      (skill_id, status, reason, updated_at, quarantined_at)
      VALUES (?, 'revoked', ?, ?, ?)
      ON CONFLICT(skill_id) DO UPDATE SET
        status='revoked', reason=excluded.reason,
        updated_at=excluded.updated_at, quarantined_at=excluded.quarantined_at`)
      .bind(skillId, String(reason).slice(0, 500), timestamp, timestamp).run();
    return this.get(skillId);
  }

  async clearAfterReview(skillId, { reviewed = false } = {}) {
    if (!validId(skillId) || reviewed !== true) throw new TypeError("Explicit security review is required");
    const timestamp = new Date().toISOString();
    await this.db.prepare(`INSERT INTO skill_security_state
      (skill_id, status, reason, updated_at, quarantined_at)
      VALUES (?, 'active', 'Cleared after explicit security review', ?, NULL)
      ON CONFLICT(skill_id) DO UPDATE SET
        status='active', reason=excluded.reason, updated_at=excluded.updated_at, quarantined_at=NULL`)
      .bind(skillId, timestamp).run();
    return this.get(skillId);
  }
}
