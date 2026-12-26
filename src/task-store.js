import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const FORMAT_VERSION = 1;
const digest = (value) => createHash("sha256").update(value).digest("hex");
const encodeId = (taskId) => Buffer.from(taskId, "utf8").toString("base64url");

function assertTaskId(taskId) {
  if (typeof taskId !== "string" || !taskId.trim()) {
    throw new TypeError("taskId must be a non-empty string");
  }
}

function serializeState(state) {
  const json = JSON.stringify(state);
  if (typeof json !== "string") throw new TypeError("task state must be JSON serializable");
  return json;
}

/**
 * Durable JSON task store for a single-process runtime.
 *
 * Writes use a same-directory temporary file + rename and restrictive
 * permissions. This is crash-resistant for process interruption, but is not
 * a multi-process database or a tamper-proof audit log.
 */
export class JsonFileTaskStore {
  constructor(directory) {
    if (typeof directory !== "string" || !directory.trim()) {
      throw new TypeError("directory must be a non-empty path");
    }
    this.directory = directory;
  }

  #path(taskId) {
    assertTaskId(taskId);
    return join(this.directory, encodeId(taskId) + ".json");
  }

  async save(state) {
    if (!state || typeof state !== "object") throw new TypeError("state must be an object");
    assertTaskId(state.taskId);
    const payload = serializeState(state);
    const envelope = JSON.stringify({
      formatVersion: FORMAT_VERSION,
      checksum: digest(payload),
      payload
    });
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const target = this.#path(state.taskId);
    const temporary = join(this.directory, "." + randomUUID() + ".tmp");
    try {
      await writeFile(temporary, envelope, { encoding: "utf8", flag: "wx", mode: 0o600 });
      await rename(temporary, target);
    } finally {
      await rm(temporary, { force: true }).catch(() => {});
    }
  }

  async load(taskId) {
    const path = this.#path(taskId);
    let raw;
    try {
      raw = await readFile(path, "utf8");
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
    let envelope;
    try {
      envelope = JSON.parse(raw);
    } catch {
      throw new Error("Task store record is not valid JSON");
    }
    if (envelope?.formatVersion !== FORMAT_VERSION || typeof envelope.payload !== "string") {
      throw new Error("Unsupported or malformed task store record");
    }
    if (digest(envelope.payload) !== envelope.checksum) {
      throw new Error("Task store checksum mismatch");
    }
    const state = JSON.parse(envelope.payload);
    if (!state || state.taskId !== taskId) throw new Error("Task store identity mismatch");
    return state;
  }

  async remove(taskId) {
    await rm(this.#path(taskId), { force: true });
  }

  async list() {
    let names;
    try {
      names = await readdir(this.directory);
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw error;
    }
    const records = [];
    for (const name of names.filter((item) => item.endsWith(".json"))) {
      const raw = await readFile(join(this.directory, name), "utf8");
      const envelope = JSON.parse(raw);
      if (envelope?.formatVersion !== FORMAT_VERSION || typeof envelope.payload !== "string" ||
          digest(envelope.payload) !== envelope.checksum) {
        throw new Error("Invalid task store record: " + name);
      }
      records.push(JSON.parse(envelope.payload));
    }
    return records;
  }
}
