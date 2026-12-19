import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const workerUrl = new URL("../cloud/task-ledger/src/index.js", import.meta.url);

test("Task Ledger claims only generic tasks, never MA Agent Orchestrator tasks", async () => {
  const source = await readFile(workerUrl, "utf8");
  assert.match(source, /WHERE id=\(SELECT id FROM tasks WHERE status='queued' AND orchestrated=0/);
  assert.match(source, /AND status='queued' AND orchestrated=0 RETURNING \*/);
});

test("Task Ledger recovery reconciliation is isolated from orchestrated tasks", async () => {
  const source = await readFile(workerUrl, "utf8");
  const reconciliation = source.slice(source.indexOf("async function reconcile"), source.indexOf("async function saveGithub"));
  assert.equal((reconciliation.match(/orchestrated=0/g) || []).length, 3);
});

test("Task Ledger deployment stays on the existing D1 and five-minute schedule", async () => {
  const config = await readFile(new URL("../cloud/task-ledger/wrangler.toml", import.meta.url), "utf8");
  assert.match(config, /name = "ma-task-ledger"/);
  assert.match(config, /database_name = "ma-cloud-db"/);
  assert.match(config, /crons = \["\*\/5 \* \* \* \*"\]/);
  assert.match(config, /workers_dev = false/);
});
