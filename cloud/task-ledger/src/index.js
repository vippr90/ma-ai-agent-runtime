const UNCERTAIN = "LEASE_EXPIRED_UNCERTAIN: worker stopped after claiming the task; the external outcome may be unknown. Blocked for reconciliation; no automatic replay.";
const now = () => new Date().toISOString();
const uuid = () => crypto.randomUUID();

async function event(db, type, detail = "") {
  await db.prepare("INSERT INTO events(id,event_type,detail,created_at) VALUES(?,?,?,?)")
    .bind(uuid(), type, String(detail).slice(0, 2000), now()).run();
}

async function reconcile(db) {
  const at = now();
  // The ledger owns only generic tasks. MA Agent Orchestrator tasks have
  // their own lease_token/lease_until protocol and must never be reconciled here.
  const row = await db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE status='running' AND orchestrated=0 AND lease_expires_at IS NOT NULL AND lease_expires_at<=?")
    .bind(at).first();
  if (!row?.n) return 0;
  await db.batch([
    db.prepare("INSERT INTO events(id,event_type,detail,created_at) SELECT lower(hex(randomblob(16))),'task.lease_expired_uncertain',id,? FROM tasks WHERE status='running' AND orchestrated=0 AND lease_expires_at IS NOT NULL AND lease_expires_at<=?").bind(at, at),
    db.prepare("UPDATE tasks SET status='blocked',lease_owner=NULL,lease_expires_at=NULL,last_error=COALESCE(last_error,?),updated_at=? WHERE status='running' AND orchestrated=0 AND lease_expires_at IS NOT NULL AND lease_expires_at<=?").bind(UNCERTAIN, at, at)
  ]);
  return row.n;
}

async function saveGithub(db, items, query) {
  const stamp = now();
  const statements = items.filter(x => !x.fork && !x.archived).slice(0, 5).map(r => db.prepare(`INSERT INTO github_candidates(full_name,description,html_url,stars,forks,language,license_spdx,license_name,pushed_at,updated_at,archived,topics_json,search_query,fetched_at)
  VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  ON CONFLICT(full_name) DO UPDATE SET description=excluded.description,html_url=excluded.html_url,stars=excluded.stars,forks=excluded.forks,language=excluded.language,license_spdx=excluded.license_spdx,license_name=excluded.license_name,pushed_at=excluded.pushed_at,updated_at=excluded.updated_at,topics_json=excluded.topics_json,search_query=excluded.search_query,fetched_at=excluded.fetched_at`)
    .bind(r.full_name, (r.description || "").slice(0, 1000), r.html_url, r.stargazers_count || 0, r.forks_count || 0, r.language || null, r.license?.spdx_id || null, r.license?.name || null, r.pushed_at || null, r.updated_at || null, 0, JSON.stringify((r.topics || []).slice(0, 30)), query, stamp));
  if (statements.length) await db.batch(statements);
  return statements.length;
}

async function executeTask(db, task) {
  let payload = {};
  try { payload = JSON.parse(task.payload_json || "{}"); }
  catch { throw new Error("Invalid task payload JSON"); }
  const type = payload.type || (/^api health$/i.test(task.title.trim()) ? "health_check" : "");
  if (type === "health_check") {
    const result = await db.prepare("SELECT 1 AS database_ok, CURRENT_TIMESTAMP AS checked_at").first();
    if (!result?.database_ok) throw new Error("D1 health check failed");
    return { type, ok: true, checked_at: now(), database: result };
  }
  if (type === "github_search") {
    const q = typeof payload.query === "string" ? payload.query.trim().slice(0, 100) : "";
    if (q.length < 3) throw new Error("github_search requires payload.query of at least 3 characters");
    const response = await fetch("https://api.github.com/search/repositories?q=" + encodeURIComponent(q + " fork:false archived:false") + "&sort=updated&order=desc&per_page=5", {
      headers: { accept: "application/vnd.github+json", "user-agent": "MA-Digital-Lifeform/0.1", "x-github-api-version": "2022-11-28" }
    });
    if (!response.ok) throw new Error("GitHub API returned HTTP " + response.status);
    const data = await response.json();
    const saved = await saveGithub(db, Array.isArray(data.items) ? data.items : [], q);
    return { type, query: q, found: (data.items || []).length, saved, checked_at: now() };
  }
  throw new Error("UNSUPPORTED_TASK_TYPE: task type is not in the safe allowlist; manual review required");
}

async function processOne(db) {
  const at = now();
  const owner = "ma-task-ledger:" + uuid();
  // MA Agent Orchestrator owns rows marked orchestrated=1. Keep both the
  // candidate selection and conditional claim fenced to generic ledger tasks.
  const task = await db.prepare(`UPDATE tasks SET status='running',lease_owner=?,lease_expires_at=?,attempt_count=attempt_count+1,started_at=COALESCE(started_at,?),updated_at=?
    WHERE id=(SELECT id FROM tasks WHERE status='queued' AND orchestrated=0 AND (next_attempt_at IS NULL OR next_attempt_at<=?) AND attempt_count<max_attempts ORDER BY created_at LIMIT 1)
    AND status='queued' AND orchestrated=0 RETURNING *`)
    .bind(owner, new Date(Date.now() + 5 * 60 * 1000).toISOString(), at, at, at).first();
  if (!task) return { processed: false };
  const attemptId = uuid();
  await db.prepare("INSERT INTO task_attempts(id,task_id,attempt_no,lease_owner,status,started_at) VALUES(?,?,?,?,?,?)")
    .bind(attemptId, task.id, task.attempt_count, owner, "started", at).run();
  try {
    const result = await executeTask(db, task);
    const finished = now();
    await db.batch([
      db.prepare("UPDATE tasks SET status='completed',result_json=?,completed_at=?,updated_at=?,lease_owner=NULL,lease_expires_at=NULL,last_error=NULL WHERE id=? AND lease_owner=?")
        .bind(JSON.stringify(result), finished, finished, task.id, owner),
      db.prepare("UPDATE task_attempts SET status='succeeded',finished_at=?,result_json=? WHERE id=?")
        .bind(finished, JSON.stringify(result), attemptId),
      db.prepare("INSERT INTO events(id,event_type,detail,created_at) VALUES(?,?,?,?)")
        .bind(uuid(), "task.completed", task.id, finished)
    ]);
    return { processed: true, task_id: task.id, status: "completed", type: result.type };
  } catch (error) {
    const message = String(error?.message || error).slice(0, 1800);
    const finished = now();
    const permanent = message.startsWith("UNSUPPORTED_TASK_TYPE") || message.startsWith("Invalid task payload") || message.includes("requires payload.query");
    const retry = !permanent && task.attempt_count < task.max_attempts;
    const next = retry ? new Date(Date.now() + Math.min(6 * 60 * 60 * 1000, Math.pow(2, task.attempt_count) * 60 * 1000)).toISOString() : null;
    const taskStatus = permanent ? "blocked" : retry ? "queued" : "failed";
    const attemptStatus = permanent ? "permanent_error" : retry ? "retryable_error" : "permanent_error";
    await db.batch([
      db.prepare("UPDATE tasks SET status=?,last_error=?,next_attempt_at=?,updated_at=?,lease_owner=NULL,lease_expires_at=NULL WHERE id=? AND lease_owner=?")
        .bind(taskStatus, message, next, finished, task.id, owner),
      db.prepare("UPDATE task_attempts SET status=?,finished_at=?,error=? WHERE id=?")
        .bind(attemptStatus, finished, message, attemptId),
      db.prepare("INSERT INTO events(id,event_type,detail,created_at) VALUES(?,?,?,?)")
        .bind(uuid(), "task." + taskStatus, task.id + ":" + message.slice(0, 500), finished)
    ]);
    return { processed: true, task_id: task.id, status: taskStatus, error: message };
  }
}

export default {
  async fetch() {
    return new Response("Not Found", { status: 404, headers: { "cache-control": "no-store" } });
  },
  async scheduled(_controller, env) {
    const reconciled = await reconcile(env.DB);
    const task = await processOne(env.DB);
    await event(env.DB, "task_engine.heartbeat", JSON.stringify({ reconciled, task, at: now() }));
  }
};
