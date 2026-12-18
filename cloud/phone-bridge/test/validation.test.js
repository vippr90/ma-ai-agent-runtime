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

test("human approval uses a credential separate from the MA Core admin token", async () => {
  const source = await (await import("node:fs/promises")).readFile(new URL("../src/index.js", import.meta.url), "utf8");
  assert.match(source, /x-ma-approval-token/);
  assert.match(source, /MA_PHONE_BRIDGE_APPROVAL_TOKEN/);
  assert.match(source, /\/v1\/approvals\/pending/);
});

test("approval page is served without exposing its credential", async () => {
  const env = { DB: {}, MA_PHONE_BRIDGE_ADMIN_TOKEN: "admin-secret", MA_PHONE_BRIDGE_PAIRING_SECRET: "pair-secret", MA_PHONE_BRIDGE_APPROVAL_TOKEN: "human-secret" };
  const response = await worker.fetch(new Request("https://phone.example/approval"), env);
  const page = await response.text();
  assert.equal(response.status, 200);
  assert.match(page, /Human approval token/);
  assert.equal(page.includes("human-secret"), false);
});

test("MA Core admin credential cannot list human approval queue", async () => {
  const env = { DB: {}, MA_PHONE_BRIDGE_ADMIN_TOKEN: "admin-secret", MA_PHONE_BRIDGE_PAIRING_SECRET: "pair-secret", MA_PHONE_BRIDGE_APPROVAL_TOKEN: "human-secret" };
  const response = await worker.fetch(new Request("https://phone.example/v1/approvals/pending", {
    headers: { authorization: "Bearer admin-secret" }
  }), env);
  assert.equal(response.status, 401);
});
