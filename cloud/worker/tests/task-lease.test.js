import test from "node:test";
import assert from "node:assert/strict";
import { claimTaskStep, reserveAgentQuota, completeTaskStep } from "../src/task-lease.js";

function fakeDb({ changes = 1, first = { request_count: 1 } } = {}) {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      return {
        bind(...values) {
          calls.push({ sql, values });
          return {
            async run() { return { meta: { changes } }; },
            async first() { return first; }
          };
        }
      };
    }
  };
}

test("step claim requires the current unexpired task lease", async () => {
  const DB = fakeDb({ changes: 1 });
  const claimed = await claimTaskStep({ DB }, {
    taskId: "task-1", stepId: "step-1", leaseToken: "lease-a",
    timestamp: "2027-01-01T00:00:00.000Z"
  });
  assert.equal(claimed, true);
  assert.match(DB.calls[0].sql, /status = 'queued'/);
  assert.match(DB.calls[0].sql, /lease_token = \?/);
  assert.match(DB.calls[0].sql, /lease_until > \?/);
  assert.deepEqual(DB.calls[0].values, [
    "2027-01-01T00:00:00.000Z", "step-1", "task-1", "task-1",
    "lease-a", "2027-01-01T00:00:00.000Z"
  ]);
});

test("step claim fails closed when another worker owns the step", async () => {
  const DB = fakeDb({ changes: 0 });
  const claimed = await claimTaskStep({ DB }, {
    taskId: "task-1", stepId: "step-1", leaseToken: "stale-lease"
  });
  assert.equal(claimed, false);
});

test("quota reservation is conditional on the same live lease and running step", async () => {
  const DB = fakeDb({ first: { request_count: 3 } });
  const quota = await reserveAgentQuota({ DB }, {
    taskId: "task-1", stepId: "step-1", leaseToken: "lease-a",
    agentId: "agent-1", usageDate: "2027-01-01", dailyLimit: 20,
    timestamp: "2027-01-01T00:00:00.000Z"
  });
  assert.deepEqual(quota, { request_count: 3 });
  assert.match(DB.calls[0].sql, /INSERT INTO agent_usage[\s\S]*SELECT \?, \?, 1 WHERE EXISTS/);
  assert.match(DB.calls[0].sql, /t\.lease_token = \?/);
  assert.match(DB.calls[0].sql, /t\.lease_until > \?/);
  assert.match(DB.calls[0].sql, /s\.status = 'running'/);
  assert.match(DB.calls[0].sql, /request_count < \?/);
  assert.deepEqual(DB.calls[0].values, [
    "agent-1", "2027-01-01", "task-1", "lease-a",
    "2027-01-01T00:00:00.000Z", "step-1", 20
  ]);
});

test("quota reservation returns null when the conditional insert cannot reserve quota", async () => {
  const DB = fakeDb({ first: null });
  const quota = await reserveAgentQuota({ DB }, {
    taskId: "task-1", stepId: "step-1", leaseToken: "stale-lease",
    agentId: "agent-1", usageDate: "2027-01-01", dailyLimit: 20
  });
  assert.equal(quota, null);
});

test("lease helpers reject incomplete identities", async () => {
  await assert.rejects(claimTaskStep({}, {}), /D1, taskId, stepId and leaseToken are required/);
  await assert.rejects(reserveAgentQuota({}, {}), /D1, task\/step\/lease\/agent identifiers/);
});

test("provider output is committed only under the same unexpired lease", async () => {
  const DB = fakeDb({ changes: 1 });
  const completed = await completeTaskStep({ DB }, {
    taskId: "task-1", stepId: "step-1", leaseToken: "lease-a",
    outputJson: JSON.stringify({ answer: "verified" }),
    timestamp: "2027-01-01T00:00:00.000Z"
  });
  assert.equal(completed, true);
  assert.match(DB.calls[0].sql, /status = 'running'/);
  assert.match(DB.calls[0].sql, /lease_token = \\?/);
  assert.match(DB.calls[0].sql, /lease_until > \\?/);
  assert.deepEqual(DB.calls[0].values, [
    JSON.stringify({ answer: "verified" }), "2027-01-01T00:00:00.000Z",
    "step-1", "task-1", "task-1", "lease-a", "2027-01-01T00:00:00.000Z"
  ]);
});

test("late provider output is discarded after lease expiry or takeover", async () => {
  const DB = fakeDb({ changes: 0 });
  const completed = await completeTaskStep({ DB }, {
    taskId: "task-1", stepId: "step-1", leaseToken: "stale-lease",
    outputJson: JSON.stringify({ answer: "late" }),
    timestamp: "2027-01-01T00:06:00.000Z"
  });
  assert.equal(completed, false);
});

test("completion helper rejects incomplete input", async () => {
  await assert.rejects(completeTaskStep({}, {}), /D1, taskId, stepId, leaseToken and outputJson are required/);
});
