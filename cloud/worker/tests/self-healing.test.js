import test from "node:test";
import assert from "node:assert/strict";
import { runSelfHealing } from "../src/self-healing.js";

test("self-healing reports unavailable without a transactional D1 batch", async () => {
  const result = await runSelfHealing({});
  assert.equal(result.status, "unavailable");
  assert.deepEqual(result.repaired, { orphanedRunningSteps: 0, staleLeaseMetadata: 0 });
});

test("self-healing applies bounded, atomic, safe-state reconciliation", async () => {
  const calls = [];
  const db = {
    prepare(sql) {
      return {
        bind(...args) {
          calls.push({ sql, args });
          return { sql, args };
        }
      };
    },
    async batch(statements) {
      assert.equal(statements.length, 2);
      return [{ meta: { changes: 2 } }, { meta: { changes: 1 } }];
    }
  };
  const result = await runSelfHealing({ DB: db }, { limit: 500 });
  assert.equal(result.status, "repaired");
  assert.deepEqual(result.repaired, { orphanedRunningSteps: 2, staleLeaseMetadata: 1 });
  assert.equal(result.batchLimit, 100);
  assert.match(calls[0].sql, /t\.status IN \('completed', 'failed', 'blocked', 'cancelled'\)/);
  assert.match(calls[0].sql, /error_code = 'WORKER_INTERRUPTED'/);
  assert.match(calls[1].sql, /lease_until = NULL, lease_token = NULL/);
  assert.ok(calls.every(call => call.args[1] === 100));
  assert.doesNotMatch(calls.map(call => call.sql).join(" "), /DELETE FROM|provider|agent_credentials/i);
});

test("self-healing returns clean when no inconsistent state exists", async () => {
  const db = {
    prepare(sql) { return { bind() { return sql; } }; },
    async batch() { return [{ meta: { changes: 0 } }, { meta: { changes: 0 } }]; }
  };
  const result = await runSelfHealing({ DB: db });
  assert.equal(result.status, "clean");
});

test("self-healing degrades safely when D1 batch fails", async () => {
  const db = {
    prepare(sql) { return { bind() { return sql; } }; },
    async batch() { throw new Error("database detail must not escape"); }
  };
  const result = await runSelfHealing({ DB: db });
  assert.equal(result.status, "degraded");
  assert.deepEqual(result.errors, ["SELF_HEALING_QUERY_FAILED"]);
});
