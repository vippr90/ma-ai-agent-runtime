import test from "node:test";
import assert from "node:assert/strict";
import worker, { validateAction } from "../src/index.js";

test("accepts only supported navigation and interaction actions", () => {
  assert.equal(validateAction("back", {}), null);
  assert.equal(validateAction("home", {}), null);
  assert.equal(validateAction("capture_screen", {}), "ACTION_NOT_ALLOWED");
  assert.equal(validateAction("run_shell", {}), "ACTION_NOT_ALLOWED");
});

test("validates package names and normalized tap coordinates", () => {
  assert.equal(validateAction("open_app", { packageName: "com.example.app" }), null);
  assert.equal(validateAction("open_app", { packageName: "../../bad" }), "PACKAGE_NAME_INVALID");
  assert.equal(validateAction("tap", { x: 0.5, y: 1 }), null);
  assert.equal(validateAction("tap", { x: 1.1, y: 0.5 }), "COORDINATES_INVALID");
});

test("validates bounded swipe duration and text length", () => {
  assert.equal(validateAction("swipe", { x1: 0, y1: 0, x2: 1, y2: 1, durationMs: 400 }), null);
  assert.equal(validateAction("swipe", { x1: 0, y1: 0, x2: 1, y2: 1, durationMs: 20 }), "GESTURE_INVALID");
  assert.equal(validateAction("type_text", { text: "hello" }), null);
  assert.equal(validateAction("type_text", { text: "x".repeat(501) }), "TEXT_INVALID");
});

test("command creation must never accept caller-supplied approval as authorization", async () => {
  const source = await (await import("node:fs/promises")).readFile(new URL("../src/index.js", import.meta.url), "utf8");
  assert.match(source, /const approved = false;/);
  assert.match(source, /Never trust a caller-supplied approved flag/);
});

test("admin approval route requires the backend admin credential", async () => {\n  const source = await (await import("node:fs/promises")).readFile(new URL("../src/index.js", import.meta.url), "utf8");\n  assert.match(source, /v1\\\\/admin\\\\/commands/);\n  assert.match(source, /if \(!admin\(request, env\)\) return json\(\{ error: "UNAUTHORIZED" \}, 401\)/);\n  assert.doesNotMatch(source, /MA_PHONE_BRIDGE_APPROVAL_TOKEN/);\n});\n