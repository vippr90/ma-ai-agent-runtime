import test from "node:test";
import assert from "node:assert/strict";
import { ensureResidentDaemon } from "../tools/deskdive/resident-daemon.mjs";

test("reuses an already-running DeskDive daemon without starting a second writer", async () => {
  const calls = [];
  const result = await ensureResidentDaemon({
    runCli: async args => { calls.push(args); return { code: 0, stdout: "{}", stderr: "" }; }
  });
  assert.equal(result, "already-running");
  assert.deepEqual(calls, [["--json", "daemon", "status"]]);
});

test("starts the resident daemon and waits for its IPC status", async () => {
  const calls = [];
  const result = await ensureResidentDaemon({
    runCli: async args => {
      calls.push(args);
      if (args.includes("start")) return { code: 0, stdout: '{"pid":123}', stderr: "" };
      return { code: calls.filter(x => x.includes("status")).length < 3 ? 1 : 0, stdout: "{}", stderr: "" };
    },
    sleepFn: async () => {}
  });
  assert.equal(result, "started");
  assert.deepEqual(calls, [
    ["--json", "daemon", "status"],
    ["--json", "daemon", "start"],
    ["--json", "daemon", "status"],
    ["--json", "daemon", "status"]
  ]);
});

test("accepts a concurrent daemon start only after IPC status succeeds", async () => {
  let statusCalls = 0;
  const result = await ensureResidentDaemon({
    runCli: async args => {
      if (args.includes("start")) return { code: 1, stdout: "", stderr: "already starting" };
      statusCalls += 1;
      return { code: statusCalls === 1 ? 1 : 0, stdout: "{}", stderr: "" };
    }
  });
  assert.equal(result, "started-concurrently");
});

test("fails closed when the daemon cannot be reached after startup", async () => {
  await assert.rejects(
    ensureResidentDaemon({
      runCli: async args => args.includes("start")
        ? { code: 0, stdout: '{"pid":123}', stderr: "" }
        : { code: 1, stdout: "", stderr: "unavailable" },
      sleepFn: async () => {},
      attempts: 2
    }),
    /DESKDIVE_DAEMON_NOT_READY/
  );
});
