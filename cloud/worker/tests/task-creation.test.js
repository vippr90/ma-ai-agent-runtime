import test from "node:test";
import assert from "node:assert/strict";
import { insertTaskWithStepsOnce } from "../src/idempotency.js";

function fakeD1({ failAt = -1 } = {}) {
  let tasks = [];
  let steps = [];
  let batchCalls = 0;

  function prepare(sql) {
    const statement = {
      sql,
      values: [],
      bind(...values) { this.values = values; return this; },
      async first() {
        if (sql.includes("FROM tasks WHERE idempotency_key")) {
          return tasks.find(task => task.idempotency_key === this.values[0]) || null;
        }
        return null;
      }
    };
    return statement;
  }

  return {
    get tasks() { return tasks; },
    get steps() { return steps; },
    get batchCalls() { return batchCalls; },
    prepare,
    async batch(statements) {
      batchCalls++;
      const nextTasks = tasks.map(item => ({ ...item }));
      const nextSteps = steps.map(item => ({ ...item }));
      const results = [];

      for (let index = 0; index < statements.length; index++) {
        if (index === failAt) throw new Error("SIMULATED_D1_BATCH_FAILURE");
        const { sql, values } = statements[index];
        if (sql.startsWith("INSERT OR IGNORE INTO tasks")) {
          const duplicate = nextTasks.some(task =>
            task.id === values[0] ||
            (values[7] != null && task.idempotency_key === values[7])
          );
          if (duplicate) {
            results.push({ meta: { changes: 0 } });
          } else {
            nextTasks.push({
              id: values[0], title: values[1], description: values[2],
              status: "queued", created_at: values[3], idempotency_key: values[7],
              payload_json: values[8]
            });
            results.push({ meta: { changes: 1 } });
          }
        } else if (sql.startsWith("INSERT INTO task_steps")) {
          const taskExists = nextTasks.some(task => task.id === values[1]);
          if (taskExists) {
            nextSteps.push({
              id: values[0], task_id: values[1], sequence_no: values[2],
              agent_id: values[3], instruction: values[4],
              depends_on_json: values[5], status: "queued"
            });
            results.push({ meta: { changes: 1 } });
          } else {
            results.push({ meta: { changes: 0 } });
          }
        } else {
          throw new Error("UNEXPECTED_SQL_IN_BATCH");
        }
      }

      // Commit the cloned state only after every statement succeeds.
      tasks = nextTasks;
      steps = nextSteps;
      return results;
    }
  };
}

const task = (overrides = {}) => ({
  id: "task-0001", title: "Atomic task", description: "Test",
  timestamp: "2026-12-31T00:00:00.000Z", orchestrated: 1,
  configJson: "{}", idempotencyKey: "request-key-0001",
  payloadJson: JSON.stringify({ title: "Atomic task", steps: 2 }),
  ...overrides
});
const plan = [
  { agentId: "agent-a", instruction: "Research", dependsOn: [] },
  { agentId: "agent-b", instruction: "Review", dependsOn: [1] }
];

test("creates the task and its complete step plan in one D1 batch", async () => {
  const DB = fakeD1();
  const result = await insertTaskWithStepsOnce({ DB }, task(), plan);
  assert.deepEqual(result, { created: true });
  assert.equal(DB.batchCalls, 1);
  assert.equal(DB.tasks.length, 1);
  assert.equal(DB.steps.length, 2);
  assert.deepEqual(DB.steps.map(step => step.sequence_no), [1, 2]);
  assert.ok(DB.steps.every(step => step.task_id === "task-0001" && step.status === "queued"));
});

test("same idempotency key and payload returns the original task without duplicating steps", async () => {
  const DB = fakeD1();
  await insertTaskWithStepsOnce({ DB }, task(), plan);
  const replay = await insertTaskWithStepsOnce(
    { DB }, task({ id: "task-0002" }), plan
  );
  assert.equal(replay.replayed, true);
  assert.equal(replay.task.id, "task-0001");
  assert.equal(DB.tasks.length, 1);
  assert.equal(DB.steps.length, 2);
});

test("reusing an idempotency key for different work is rejected without attaching steps", async () => {
  const DB = fakeD1();
  await insertTaskWithStepsOnce({ DB }, task(), plan);
  const conflict = await insertTaskWithStepsOnce(
    { DB }, task({ id: "task-0002", payloadJson: JSON.stringify({ title: "Different work" }) }),
    [{ agentId: "agent-c", instruction: "Do not attach", dependsOn: [] }]
  );
  assert.equal(conflict.conflict, true);
  assert.equal(conflict.task.id, "task-0001");
  assert.equal(DB.tasks.length, 1);
  assert.equal(DB.steps.length, 2);
});

test("a failed step insert rolls back the task row and every earlier step", async () => {
  const DB = fakeD1({ failAt: 2 });
  await assert.rejects(
    insertTaskWithStepsOnce({ DB }, task(), plan),
    /SIMULATED_D1_BATCH_FAILURE/
  );
  assert.equal(DB.tasks.length, 0);
  assert.equal(DB.steps.length, 0);
});
