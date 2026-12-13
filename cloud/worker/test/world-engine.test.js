import test from "node:test";
import assert from "node:assert/strict";
import { applyWorldAction, createWorld, observeWorld } from "../src/world-engine.js";

const move = (world, actionId, direction) => applyWorldAction(world, {
  actionId,
  expectedRevision: world.revision,
  name: "move",
  input: { direction }
});

test("observation exposes structured state and a bounded action list", () => {
  const view = observeWorld(createWorld());
  assert.deepEqual(view.position, { x: 0, y: 0 });
  assert.equal(view.revision, 0);
  assert.ok(view.availableActions.includes("move:east"));
});

test("valid move advances position and revision", () => {
  const world = createWorld();
  const result = move(world, "action-0001", "east");
  assert.deepEqual(result.world.position, { x: 1, y: 0 });
  assert.equal(result.world.revision, 1);
  assert.equal(result.world.energy, 29);
});

test("duplicate action ID is idempotent", () => {
  const world = createWorld();
  const first = move(world, "action-0002", "east");
  const second = move(first.world, "action-0002", "east");
  assert.equal(second.duplicate, true);
  assert.deepEqual(second.world.position, { x: 1, y: 0 });
  assert.equal(second.world.revision, 1);
});

test("stale revision is rejected", () => {
  const world = createWorld();
  assert.throws(() => applyWorldAction(world, {
    actionId: "action-0003",
    expectedRevision: 9,
    name: "wait",
    input: {}
  }), /STALE_REVISION/);
});

test("unlisted action and invalid direction are rejected", () => {
  const world = createWorld();
  assert.throws(() => applyWorldAction(world, {
    actionId: "action-0004",
    expectedRevision: 0,
    name: "run-shell",
    input: {}
  }), /ACTION_NOT_ALLOWED/);
  assert.throws(() => move(world, "action-0005", "teleport"), /DIRECTION_NOT_ALLOWED/);
});

test("walls and map boundaries cannot be crossed", () => {
  const world = createWorld();
  assert.throws(() => move(world, "action-0006", "north"), /OUT_OF_BOUNDS/);
  assert.throws(() => move(world, "action-0007", "south"), /BLOCKED/);
});

test("action budget is enforced", () => {
  let world = createWorld();
  world.energy = 1;
  world = move(world, "action-0008", "east").world;
  assert.equal(world.energy, 0);
  assert.throws(() => applyWorldAction(world, {
    actionId: "action-0009",
    expectedRevision: world.revision,
    name: "wait",
    input: {}
  }), /BUDGET_EXHAUSTED/);
});
