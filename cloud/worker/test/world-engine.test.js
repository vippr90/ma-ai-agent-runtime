import test from "node:test";
import assert from "node:assert/strict";
import { applyWorldAction, createWorld, observeWorld } from "../src/world-engine.js";

const move = (world, actionId, direction) => applyWorldAction(world, {
  actionId, expectedRevision: world.revision, name: "move", input: { direction }
});

test("observation exposes structured state and bounded actions", () => {
  const view = observeWorld(createWorld());
  assert.deepEqual(view.position, { x: 0, y: 0 });
  assert.ok(view.availableActions.includes("move:east"));
});
test("valid move advances position and revision", () => {
  const result = move(createWorld(), "action-0001", "east");
  assert.deepEqual(result.world.position, { x: 1, y: 0 });
  assert.equal(result.world.revision, 1);
  assert.equal(result.world.energy, 29);
});
test("duplicate action ID is idempotent", () => {
  const first = move(createWorld(), "action-0002", "east");
  const second = move(first.world, "action-0002", "east");
  assert.equal(second.duplicate, true);
  assert.equal(second.world.revision, 1);
});
test("stale revision is rejected", () => {
  assert.throws(() => applyWorldAction(createWorld(), {
    actionId: "action-0003", expectedRevision: 9, name: "wait", input: {}
  }), /STALE_REVISION/);
});
test("unlisted action and invalid direction are rejected", () => {
  const world = createWorld();
  assert.throws(() => applyWorldAction(world, {
    actionId: "action-0004", expectedRevision: 0, name: "run-shell", input: {}
  }), /ACTION_NOT_ALLOWED/);
  assert.throws(() => move(world, "action-0005", "teleport"), /DIRECTION_NOT_ALLOWED/);
});
test("walls and map boundaries cannot be crossed", () => {
  const world = move(createWorld(), "action-0006", "south").world;
  assert.throws(() => move(world, "action-0007", "east"), /BLOCKED/);
  assert.throws(() => move(createWorld(), "action-0008", "north"), /OUT_OF_BOUNDS/);
});
test("action budget is enforced", () => {
  let world = createWorld();
  world.energy = 1;
  world = move(world, "action-0009", "east").world;
  assert.equal(world.energy, 0);
  assert.throws(() => applyWorldAction(world, {
    actionId: "action-0010", expectedRevision: world.revision, name: "wait", input: {}
  }), /BUDGET_EXHAUSTED/);
});
