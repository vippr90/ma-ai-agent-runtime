// Ensure the official DeskDive single-writer daemon is running before MCP attaches.
export async function ensureResidentDaemon({ runCli, sleepFn, log = () => {}, attempts = 20 }) {
  const statusArgs = ["--json", "daemon", "status"];
  let status = await runCli(statusArgs, 10_000);
  if (status.code === 0) {
    log("DeskDive resident daemon is already running.");
    return "already-running";
  }

  const started = await runCli(["--json", "daemon", "start"], 75_000);
  if (started.code !== 0) {
    // Another startup path may have won the race. Accept only a confirmed IPC status.
    status = await runCli(statusArgs, 10_000);
    if (status.code !== 0) {
      const detail = (started.stderr || started.stdout || "exit " + started.code)
        .replace(/[\\x00-\\x1f\\x7f]/g, " ").slice(0, 400);
      throw new Error("DESKDIVE_DAEMON_START_FAILED: " + detail);
    }
    log("DeskDive resident daemon became available during concurrent startup.");
    return "started-concurrently";
  }

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    status = await runCli(statusArgs, 10_000);
    if (status.code === 0) {
      log("DeskDive resident daemon started and its local IPC endpoint is ready.");
      return "started";
    }
    await sleepFn(500);
  }
  throw new Error("DESKDIVE_DAEMON_NOT_READY: daemon start returned successfully but IPC status is unavailable.");
}
