const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;

const RULES = Object.freeze({
  INTERNAL_ERROR: {
    category: "runtime",
    severity: "high",
    recommendation: "Inspect the sanitized route and recent deployment; reproduce in an isolated environment before changing code.",
    automaticAction: "none"
  },
  PROVIDER_FAILURE: {
    category: "provider",
    severity: "warning",
    recommendation: "Check provider availability, timeout and quorum evidence. Do not replay non-idempotent actions automatically.",
    automaticAction: "none"
  },
  TASK_STEP_FAILURE: {
    category: "task-execution",
    severity: "warning",
    recommendation: "Inspect the failed step and provider result; retry only through an explicitly idempotent task policy.",
    automaticAction: "none"
  },
  D1_BINDING_MISSING: {
    category: "configuration",
    severity: "critical",
    recommendation: "Verify Worker bindings and deployment configuration. Never alter credentials automatically.",
    automaticAction: "none"
  },
  SELF_HEALING_QUERY_FAILED: {
    category: "database",
    severity: "high",
    recommendation: "Inspect D1 availability and schema compatibility; preserve production data and avoid destructive repair.",
    automaticAction: "none"
  },
  UNKNOWN_ERROR: {
    category: "unknown",
    severity: "warning",
    recommendation: "Collect a reproducible test case and inspect the relevant component in an isolated environment.",
    automaticAction: "none"
  }
});

function safeCode(value) {
  const normalized = String(value || "UNKNOWN_ERROR").toUpperCase().replace(/[^A-Z0-9_.-]/g, "_").slice(0, 80);
  return RULES[normalized] ? normalized : "UNKNOWN_ERROR";
}

function safeSource(value) {
  return String(value || "unknown").toLowerCase().replace(/[^a-z0-9_.-]/g, "_").slice(0, 60) || "unknown";
}

function safeRoute(value) {
  return String(value || "").split("?")[0]
    .replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, ":id")
    .replace(/\/[0-9]{4,}(?=\/|$)/g, "/:id")
    .slice(0, 120);
}

function safeContext(context = {}) {
  const result = {};
  if (typeof context.component === "string") result.component = context.component.replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 60);
  if (typeof context.route === "string") result.route = safeRoute(context.route);
  if (typeof context.method === "string" && /^[A-Z]{3,10}$/.test(context.method)) result.method = context.method;
  return result;
}

async function fingerprint(source, code) {
  const bytes = new TextEncoder().encode(source + ":" + code);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, "0")).join("");
}

export function classifyIncident({ source, code } = {}) {
  const normalizedCode = safeCode(code);
  const rule = RULES[normalizedCode];
  return {
    source: safeSource(source),
    code: normalizedCode,
    category: rule.category,
    severity: rule.severity,
    recommendation: rule.recommendation,
    automaticAction: rule.automaticAction
  };
}

/**
 * Store a privacy-minimized incident. Raw messages, stack traces, request bodies,
 * credentials, prompts, memory contents and provider responses are never stored.
 */
export async function recordIncident(env, { source, code, context } = {}) {
  if (!env?.DB?.prepare) return { status: "unavailable", code: "D1_BINDING_MISSING" };
  const classification = classifyIncident({ source, code });
  const incidentFingerprint = await fingerprint(classification.source, classification.code);
  const timestamp = new Date().toISOString();
  const id = incidentFingerprint.slice(0, 32);
  const contextJson = JSON.stringify(safeContext(context));
  try {
    await env.DB.prepare(
      "INSERT INTO system_incidents (id, fingerprint, source, error_code, category, severity, status, occurrences, first_seen_at, last_seen_at, context_json) " +
      "VALUES (?, ?, ?, ?, ?, ?, 'open', 1, ?, ?, ?) " +
      "ON CONFLICT(fingerprint) DO UPDATE SET last_seen_at = excluded.last_seen_at, " +
      "occurrences = MIN(system_incidents.occurrences + 1, 1000000), " +
      "status = CASE WHEN system_incidents.status = 'resolved' THEN 'open' ELSE system_incidents.status END, " +
      "context_json = excluded.context_json"
    ).bind(id, incidentFingerprint, classification.source, classification.code, classification.category,
      classification.severity, timestamp, timestamp, contextJson).run();
    return { status: "recorded", id, ...classification, observedAt: timestamp };
  } catch {
    return { status: "degraded", code: "INCIDENT_WRITE_FAILED" };
  }
}

export async function listIncidents(env, { limit = DEFAULT_LIMIT } = {}) {
  if (!env?.DB?.prepare) return { status: "unavailable", incidents: [], summary: { open: 0, critical: 0, high: 0, warning: 0 } };
  const boundedLimit = Math.max(1, Math.min(MAX_LIMIT, Math.trunc(Number(limit) || DEFAULT_LIMIT)));
  try {
    const rows = await env.DB.prepare(
      "SELECT id, source, error_code, category, severity, status, occurrences, first_seen_at, last_seen_at, context_json " +
      "FROM system_incidents WHERE status != 'resolved' " +
      "ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 ELSE 2 END, last_seen_at DESC LIMIT ?"
    ).bind(boundedLimit).all();
    const incidents = (rows.results || []).map(row => {
      const classification = classifyIncident({ source: row.source, code: row.error_code });
      let context = {};
      try { context = JSON.parse(row.context_json || "{}"); } catch { /* malformed optional context is omitted */ }
      return {
        id: row.id,
        source: classification.source,
        code: classification.code,
        category: classification.category,
        severity: classification.severity,
        status: row.status,
        occurrences: Number(row.occurrences) || 0,
        firstSeenAt: row.first_seen_at,
        lastSeenAt: row.last_seen_at,
        context: safeContext(context),
        recommendation: classification.recommendation,
        automaticAction: classification.automaticAction
      };
    });
    return {
      status: "ok",
      checkedAt: new Date().toISOString(),
      summary: {
        open: incidents.length,
        critical: incidents.filter(item => item.severity === "critical").length,
        high: incidents.filter(item => item.severity === "high").length,
        warning: incidents.filter(item => item.severity === "warning").length
      },
      incidents,
      limit: boundedLimit
    };
  } catch {
    return { status: "degraded", incidents: [], summary: { open: 0, critical: 0, high: 0, warning: 0 }, errors: ["INCIDENT_READ_FAILED"] };
  }
}
