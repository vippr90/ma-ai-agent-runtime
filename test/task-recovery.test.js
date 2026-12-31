import test from "node:test";
import assert from "node:assert/strict";
import { failInterruptedSteps } from "../cloud/worker/src/task-recovery.js";

function fakeDb(changes = 1) {
  const calls = [];
  return {
    calls,
    DB: {
      prepare(sql) {
        return {
          bind(...values) {
            return {
              async run() {
                calls.push({ sql, values });
                return { meta: { changes } };
              }
            };
          }
        };
      }
    }
  };
}

test("interrupted running steps are failed with the active lease fence", async () => {
  const env = fakeDb(2);
  const changed = await failInterruptedSteps(env, "task-1", "lease-1", "2026-12-31T12:00:00.000Z");
  assert.equal(changed, 2);
  assert.equal(env.calls.length, 1);
  assert.match(env.calls[0].sql, /status = 'failed'/);
  assert.match(env.calls[0].sql, /error_code = 'WORKER_INTERRUPTED'/);
  assert.match(env.calls[0].sql, /tasks\.lease_token = \?/);
  assert.match(env.calls[0].sql, /tasks\.status = 'running'/);
  assert.deepEqual(env.calls[0].values, ["2026-12-31T12:00:00.000Z", "task-1", "lease-1"]);
});

test("recovery is idempotent when no running step remains", async () => {
  const env = fakeDb(0);
  assert.equal(await failInterruptedSteps(env, "task-1", "lease-1", "2026-12-31T12:00:00.000Z"), 0);
});

test("recovery rejects missing task or lease identity", async () => {
  await assert.rejects(() => failInterruptedSteps(fakeDb(), "", "lease-1"), /required/);
  await assert.rejects(() => failInterruptedSteps(fakeDb(), "task-1", ""), /required/);
});
