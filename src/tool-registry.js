import { ToolNotFoundError, MAError } from "./errors.js";

function freezeDeep(value, seen = new WeakSet()) {
  if (value === null || typeof value !== "object" || seen.has(value)) return value;
  seen.add(value);
  for (const key of Reflect.ownKeys(value)) freezeDeep(value[key], seen);
  return Object.freeze(value);
}

export class ToolRegistry {
  #tools = new Map();

  register({ name, description = "", inputSchema = {}, execute, tags = [] }) {
    if (!name || typeof name !== "string") throw new MAError("Tool name is required", "INVALID_TOOL");
    if (this.#tools.has(name)) throw new MAError(`Tool already registered: ${name}`, "DUPLICATE_TOOL");
    if (typeof execute !== "function") throw new MAError("Tool execute must be a function", "INVALID_TOOL");
    const schemaSnapshot = freezeDeep(structuredClone(inputSchema));
    const tagSnapshot = Object.freeze([...tags]);
    this.#tools.set(name, Object.freeze({ name, description, inputSchema: schemaSnapshot, execute, tags: tagSnapshot }));
    return this;
  }

  get(name) {
    const tool = this.#tools.get(name);
    if (!tool) throw new ToolNotFoundError(name);
    return tool;
  }

  list() {
    return [...this.#tools.values()].map(({ name, description, inputSchema, tags }) =>
      ({ name, description, inputSchema: structuredClone(inputSchema), tags: [...tags] }));
  }
}
