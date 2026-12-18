import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { NodeChildProcessExecutor } from "../src/node-child-process-executor.js";

let directory;
let evaluatorPath;
test.before(async () => {
  directory = await mkdtemp(join(tmpdir(), "ma-policy-executor-"));
  evaluatorPath = join(directory, "evaluator.mjs");
  await writeFile(evaluatorPath, `export async function evaluate(payload) { return { decision: "allow", reason: payload.taskId }; }\n`);
});
test.after(async () => { await rm(directory, { recursive: true, force: true }); });

test("executes trusted evaluator in child process and returns JSON result", async () => {
  const executor = new NodeChildProcessExecutor({ evaluatorModule: evaluatorPath });
  const result = await executor.evaluate({ taskId: "child-ok" });
  assert.deepEqual(result, { decision: "allow", reason: "child-ok" });
});

test("rejects relative evaluator paths", () => {
  assert.throws(() => new NodeChildProcessExecutor({ evaluatorModule: "./policy.js" }), /absolute path or file URL/);
});

test("rejects oversized input before spawning evaluator", async () => {
  const executor = new NodeChildProcessExecutor({ evaluatorModule: evaluatorPath, maxInputBytes: 8 });
  await assert.rejects(executor.evaluate({ taskId: "too-large" }), /maxInputBytes/);
});

test("kills a non-terminating evaluator on timeout", async () => {
  const hangingPath = join(directory, "hang.mjs");
  await writeFile(hangingPath, `export async function evaluate() { return new Promise(() => {}); }\n`);
  const executor = new NodeChildProcessExecutor({ evaluatorModule: hangingPath, timeoutMs: 1000 });
  await assert.rejects(executor.evaluate({}), /timed out/);
});

test("kills evaluator when parent signal is aborted", async () => {
  const hangingPath = join(directory, "hang.mjs");
  const controller = new AbortController();
  const executor = new NodeChildProcessExecutor({ evaluatorModule: pathToFileURL(hangingPath).href, timeoutMs: 5000 });
  const pending = executor.evaluate({}, { signal: controller.signal });
  setTimeout(() => controller.abort(), 100);
  await assert.rejects(pending, /aborted/);
});

test("rejects oversized evaluator output", async () => {
  const largePath = join(directory, "large.mjs");
  await writeFile(largePath, `export function evaluate() { return { decision: "allow", reason: "x".repeat(1000) }; }\n`);
  const executor = new NodeChildProcessExecutor({ evaluatorModule: largePath, maxOutputBytes: 32 });
  await assert.rejects(executor.evaluate({}), /maxOutputBytes/);
});

test("rejects evaluator load errors and fails closed at provider boundary", async () => {
  const missing = join(directory, "missing.mjs");
  const executor = new NodeChildProcessExecutor({ evaluatorModule: missing });
  await assert.rejects(executor.evaluate({}), /Cannot find module|Cannot find package|ERR_MODULE_NOT_FOUND/);
});
