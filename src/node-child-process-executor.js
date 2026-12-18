import { fork } from "node:child_process";
import { isAbsolute, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const CHILD_ENTRY = fileURLToPath(new URL("./node-policy-evaluator-child.js", import.meta.url));

function normalizeModuleUrl(value) {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError("evaluatorModule must be an absolute path or file URL");
  }
  if (value.startsWith("file:")) return new URL(value).href;
  if (!isAbsolute(value)) throw new TypeError("evaluatorModule must be an absolute path or file URL");
  return pathToFileURL(resolve(value)).href;
}

/** Runs a trusted evaluator in a fresh killable Node.js process; not an OS sandbox. */
export class NodeChildProcessExecutor {
  constructor({ evaluatorModule, timeoutMs = 1000, maxInputBytes = 64 * 1024, maxOutputBytes = 64 * 1024, env = {} } = {}) {
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1) throw new TypeError("timeoutMs must be a positive integer");
    if (!Number.isInteger(maxInputBytes) || maxInputBytes < 1) throw new TypeError("maxInputBytes must be a positive integer");
    if (!Number.isInteger(maxOutputBytes) || maxOutputBytes < 1) throw new TypeError("maxOutputBytes must be a positive integer");
    if (!env || typeof env !== "object" || Array.isArray(env) ||
        Object.entries(env).some(([key, value]) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || typeof value !== "string")) {
      throw new TypeError("env must be an object of string environment values");
    }
    this.evaluatorUrl = normalizeModuleUrl(evaluatorModule);
    this.timeoutMs = timeoutMs;
    this.maxInputBytes = maxInputBytes;
    this.maxOutputBytes = maxOutputBytes;
    this.env = { ...env };
  }

  evaluate(payload, { signal } = {}) {
    let serialized;
    try { serialized = JSON.stringify(payload); }
    catch { return Promise.reject(new TypeError("Policy input must be JSON-serializable")); }
    if (serialized === undefined) return Promise.reject(new TypeError("Policy input must be JSON-serializable"));
    if (Buffer.byteLength(serialized, "utf8") > this.maxInputBytes) {
      return Promise.reject(new RangeError("Policy input exceeds maxInputBytes"));
    }
    if (signal?.aborted) return Promise.reject(new Error("Policy evaluation aborted"));

    return new Promise((resolveResult, rejectResult) => {
      // Do not inherit application secrets or the full parent environment.
      const platformEnv = process.platform === "win32"
        ? Object.fromEntries(["SYSTEMROOT", "WINDIR", "TEMP", "TMP"].filter(key => process.env[key]).map(key => [key, process.env[key]]))
        : {};
      const child = fork(CHILD_ENTRY, [this.evaluatorUrl], {
        env: { ...platformEnv, ...this.env },
        execArgv: [],
        stdio: ["ignore", "ignore", "ignore", "ipc"],
        serialization: "json",
        windowsHide: true
      });
      let settled = false;
      let timeoutId;

      const cleanup = () => {
        clearTimeout(timeoutId);
        signal?.removeEventListener("abort", abort);
        child.removeListener("message", onMessage);
        child.removeListener("error", onError);
        child.removeListener("exit", onExit);
      };
      const terminate = () => {
        if (child.connected) child.disconnect();
        if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      };
      const finish = (error, value) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (error) {
          terminate();
          rejectResult(error);
        } else {
          resolveResult(value);
        }
      };
      const abort = () => finish(new Error("Policy evaluation aborted"));
      const onError = error => finish(new Error(`Policy evaluator process error: ${error.message}`));
      const onExit = (code, childSignal) => {
        if (!settled) finish(new Error(`Policy evaluator exited without a result (code=${code}, signal=${childSignal})`));
      };
      const onMessage = message => {
        if (!message || typeof message !== "object" || typeof message.ok !== "boolean") {
          finish(new TypeError("Policy evaluator returned an invalid IPC message"));
          return;
        }
        if (!message.ok) {
          finish(new Error(typeof message.error === "string" ? message.error : "Policy evaluator failed"));
          return;
        }
        let output;
        try { output = JSON.stringify(message.value); }
        catch { finish(new TypeError("Policy evaluator output must be JSON-serializable")); return; }
        if (output === undefined || Buffer.byteLength(output, "utf8") > this.maxOutputBytes) {
          finish(new RangeError("Policy evaluator output exceeds maxOutputBytes"));
          return;
        }
        finish(null, message.value);
        terminate();
      };

      child.on("message", onMessage);
      child.on("error", onError);
      child.on("exit", onExit);
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) { abort(); return; }
      timeoutId = setTimeout(() => finish(new Error("Policy evaluator process timed out")), this.timeoutMs);
      child.send({ payload: JSON.parse(serialized) }, error => {
        if (error) finish(new Error(`Unable to send policy input: ${error.message}`));
      });
    });
  }
}
