import test from "node:test";
import assert from "node:assert/strict";
import { canonicalJson, sha256Hex } from "../src/json.js";

test("canonical JSON sorts object keys recursively but preserves array order", () => {
  assert.equal(
    canonicalJson({ z: 1, a: { y: 2, x: 3 }, list: [2, 1] }),
    '{"a":{"x":3,"y":2},"list":[2,1],"z":1}'
  );
});

test("SHA-256 helper returns a stable lowercase hexadecimal digest", async () => {
  assert.equal(
    await sha256Hex("abc"),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
  );
});
