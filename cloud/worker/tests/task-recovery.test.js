import test from "node:test";
import assert from "node:assert/strict";
import { failInterruptedSteps } from "../src/task-recovery.js";

function fakeD1(changes = 0) {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      return {
        bind(...values) {
          calls.push({ sql, values });
          return { async run() { return { meta: { changes } }; } };
        }
      };
    }
  };
}

test("interrupted steps are failed only under the currently held task lease", async () => {
  const DB = fakeD1(2);
  const result = await failInterruptedSteps(
    { DB }, "task-123", "lease-current", "2026-12-31T12:00:00.000Z"
  );
  assert.equal(result, 2);
  assert.equal(DB.calls.length, 1);
  const { sql, values } = DB.calls[0];
  assert.match(sql, /WHERE task_id = \\? AND status = 'running'/);
  assert.match(sql, /tasks\.lease_token = \?/);
  assert.match(sql, /tasks\.status = 'running'/);
  assert.deepEqual(values, ["2026-12-31T12:00:00.000Z", "task-123", "lease-current"]);
});

test("no interrupted steps is a safe no-op", async () => {
  const DB = fakeD1(0);
  assert.equal(await failInterruptedSteps({ DB }, "task-123", "lease-current"), 0);
});

test("recovery refuses missing database, task ID or lease token", async () => {
  await assert.rejects(failInterruptedSteps({}, "task-123", "lease-current"), /D1, taskId and leaseToken are required/);
  const DB = fakeD1();
  await assert.rejects(failInterruptedSteps({ DB }, "", "lease-current"), /D1, taskId and leaseToken are required/);
  await assert.rejects(failInterruptedSteps({ DB }, "task-123", ""), /D1, taskId and leaseToken are required/);
  assert.equal(DB.calls.length, 0);
});
