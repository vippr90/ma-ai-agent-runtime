import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import worker from "../cloud/worker/src/index.js";

test("Core scheduler checks the durable queue every minute", async () => {
  const config = await readFile(new URL("../cloud/worker/wrangler.toml", import.meta.url), "utf8");
  assert.match(config, /crons\s*=\s*\["\* \* \* \* \*"\]/);
});

test("idle Core scheduler does not append heartbeat rows", async () => {
  const statements = [];
  const env = {
    DB: {
      prepare(sql) {
        statements.push(sql);
        return {
          bind() { return this; },
          async first() { return null; }
        };
      }
    }
  };
  const pending = [];
  worker.scheduled({ cron: "* * * * *" }, env, { waitUntil(promise) { pending.push(promise); } });
  await Promise.all(pending);
  assert.equal(statements.length, 1);
  assert.match(statements[0], /SELECT id FROM tasks/);
  assert.doesNotMatch(statements.join("\n"), /INSERT INTO events/);
});
