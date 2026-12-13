const DIRECTIONS = Object.freeze({
  north: [0, -1],
  south: [0, 1],
  west: [-1, 0],
  east: [1, 0]
});

const DEFAULT_MAP = Object.freeze([
  ".....",
  ".#.#.",
  "...#.",
  "#....",
  "....."
]);

export function createWorld({ worldId = "ma-world-lab", playerId = "player-1" } = {}) {
  return {
    worldId,
    playerId,
    revision: 0,
    position: { x: 0, y: 0 },
    goal: { x: 4, y: 4 },
    energy: 30,
    status: "active",
    map: DEFAULT_MAP.map(row => [...row]),
    appliedActions: []
  };
}

export function observeWorld(world) {
  return {
    worldId: world.worldId,
    revision: world.revision,
    position: { ...world.position },
    goal: { ...world.goal },
    energy: world.energy,
    status: world.status,
    availableActions: world.status === "active" && world.energy > 0
      ? ["move:north", "move:south", "move:east", "move:west", "wait"]
      : []
  };
}

export function applyWorldAction(world, action) {
  if (!action || typeof action !== "object") throw new TypeError("Action must be an object");
  if (typeof action.actionId !== "string" || action.actionId.length < 8 || action.actionId.length > 128) {
    throw new TypeError("actionId must contain 8-128 characters");
  }
  if (!Number.isInteger(action.expectedRevision)) throw new TypeError("expectedRevision must be an integer");

  const prior = world.appliedActions.find(item => item.actionId === action.actionId);
  if (prior) return { world, duplicate: true, outcome: { ...prior.outcome } };

  if (world.status !== "active") throw new Error("WORLD_NOT_ACTIVE");
  if (world.energy <= 0) throw new Error("BUDGET_EXHAUSTED");
  if (action.expectedRevision !== world.revision) throw new Error("STALE_REVISION");
  if (action.name !== "move" && action.name !== "wait") throw new Error("ACTION_NOT_ALLOWED");

  const next = structuredClone(world);
  let moved = false;

  if (action.name === "move") {
    const delta = DIRECTIONS[action.input?.direction];
    if (!delta) throw new Error("DIRECTION_NOT_ALLOWED");
    const x = next.position.x + delta[0];
    const y = next.position.y + delta[1];
    if (y < 0 || y >= next.map.length || x < 0 || x >= next.map[0].length) {
      throw new Error("OUT_OF_BOUNDS");
    }
    if (next.map[y][x] === "#") throw new Error("BLOCKED");
    next.position = { x, y };
    moved = true;
  } else if (action.input && Object.keys(action.input).length > 0) {
    throw new Error("WAIT_INPUT_NOT_ALLOWED");
  }

  next.energy -= 1;
  next.revision += 1;
  if (next.position.x === next.goal.x && next.position.y === next.goal.y) {
    next.status = "completed";
  }

  const outcome = {
    moved,
    position: { ...next.position },
    energy: next.energy,
    status: next.status,
    revision: next.revision
  };
  next.appliedActions.push({ actionId: action.actionId, outcome });
  if (next.appliedActions.length > 256) next.appliedActions.shift();

  return { world: next, duplicate: false, outcome };
}
