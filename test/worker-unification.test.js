import test from "node:test";
import assert from "node:assert/strict";
import canonical from "../workers/ma-cloud-workspace/index.js";
import legacyEntrypoint from "../cloud/worker/src/index.js";

test("legacy Worker entrypoint delegates to the single canonical Workforce Worker", () => {
  assert.equal(legacyEntrypoint, canonical);
});
