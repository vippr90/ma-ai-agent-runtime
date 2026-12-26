const REQUIRED_TABLES = ["agents", "tasks", "task_steps", "memory", "events"];
const OPTIONAL_TABLES = ["agent_credentials", "agent_security_events", "ai_runs", "memory_associations"];

function countValue(row) {
  const value = Number(row?.count ?? 0);
  return Number.isFinite(value) ? value : 0;
}

export function summarizeDiagnostics({ tables = [], counts = {}, taskStatuses = {}, staleTasks = 0, suspendedAgents = 0, errors = [] } = {}) {
  const available = new Set(tables);
  const missingRequired = REQUIRED_TABLES.filter(name => !available.has(name));
  const missingOptional = OPTIONAL_TABLES.filter(name => !available.has(name));
  const failedTasks = Number(taskStatuses.failed || 0);
  const warnings = [];
  if (missingOptional.length) warnings.push({ code: "OPTIONAL_TABLES_MISSING", count: missingOptional.length });
  if (staleTasks > 0) warnings.push({ code: "STALE_TASK_LEASES", count: staleTasks });
  if (failedTasks > 0) warnings.push({ code: "FAILED_TASKS_PRESENT", count: failedTasks });
  if (suspendedAgents > 0) warnings.push({ code: "SUSPENDED_AGENTS_PRESENT", count: suspendedAgents });
  if (errors.length) warnings.push({ code: "DIAGNOSTIC_QUERY_ERRORS", count: errors.length });
  return {
    status: missingRequired.length || errors.length ? "degraded" : warnings.length ? "warning" : "healthy",
    checkedAt: new Date().toISOString(),
    checks: {
      requiredTables: { status: missingRequired.length ? "failed" : "passed", missing: missingRequired },
      optionalTables: { status: missingOptional.length ? "warning" : "passed", missing: missingOptional },
      databaseCounts: counts,
      taskStatuses,
      staleTaskLeases: staleTasks,
      suspendedAgents
    },
    warnings,
    errors: errors.map(item => ({ check: String(item.check || "unknown").slice(0, 80), code: String(item.code || "QUERY_FAILED").slice(0, 80) }))
  };
}

export async function runSelfDiagnostics(env) {
  const errors = [];
  if (!env?.DB?.prepare) {
    return summarizeDiagnostics({ errors: [{ check: "database_binding", code: "D1_BINDING_MISSING" }] });
  }

  let tables = [];
  try {
    const result = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all();
    tables = (result.results || []).map(row => String(row.name));
  } catch {
    return summarizeDiagnostics({ errors: [{ check: "database_catalog", code: "CATALOG_QUERY_FAILED" }] });
  }

  const counts = {};
  for (const table of [...REQUIRED_TABLES, ...OPTIONAL_TABLES]) {
    if (!tables.includes(table)) continue;
    try {
      const row = await env.DB.prepare("SELECT COUNT(*) AS count FROM " + table).first();
      counts[table] = countValue(row);
    } catch {
      errors.push({ check: "count_" + table, code: "COUNT_QUERY_FAILED" });
    }
  }

  let taskStatuses = {};
  if (tables.includes("tasks")) {
    try {
      const result = await env.DB.prepare("SELECT status, COUNT(*) AS count FROM tasks GROUP BY status").all();
      taskStatuses = Object.fromEntries((result.results || []).map(row => [String(row.status), countValue(row)]));
    } catch {
      errors.push({ check: "task_statuses", code: "STATUS_QUERY_FAILED" });
    }
  }

  let staleTasks = 0;
  if (tables.includes("tasks")) {
    try {
      const row = await env.DB.prepare("SELECT COUNT(*) AS count FROM tasks WHERE status = 'running' AND lease_until IS NOT NULL AND lease_until < ?").bind(new Date().toISOString()).first();
      staleTasks = countValue(row);
    } catch {
      errors.push({ check: "stale_task_leases", code: "LEASE_QUERY_FAILED" });
    }
  }

  let suspendedAgents = 0;
  if (tables.includes("agents")) {
    try {
      const row = await env.DB.prepare("SELECT COUNT(*) AS count FROM agents WHERE status = 'suspended'").first();
      suspendedAgents = countValue(row);
    } catch {
      errors.push({ check: "suspended_agents", code: "AGENT_STATUS_QUERY_FAILED" });
    }
  }

  return summarizeDiagnostics({ tables, counts, taskStatuses, staleTasks, suspendedAgents, errors });
}
