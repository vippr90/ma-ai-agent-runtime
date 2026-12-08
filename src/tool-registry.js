import { ToolNotFoundError, MAError } from "./errors.js";

export class ToolRegistry {
  #tools = new Map();

  register({ name, description = "", inputSchema = {}, execute, tags = [] }) {
    if (!name || typeof name !== "string") throw new MAError("Tool name is required", "INVALID_TOOL");
    if (this.#tools.has(name)) throw new MAError(`Tool already registered: ${name}`, "DUPLICATE_TOOL");
    if (typeof execute !== "function") throw new MAError("Tool execute must be a function", "INVALID_TOOL");
    this.#tools.set(name, Object.freeze({ name, description, inputSchema, execute, tags: [...tags] }));
    return this;
  }

  get(name) {
    const tool = this.#tools.get(name);
    if (!tool) throw new ToolNotFoundError(name);
    return tool;
  }

  list() {
    return [...this.#tools.values()].map(({ name, description, inputSchema, tags }) =>
      ({ name, description, inputSchema, tags: [...tags] }));
  }
}
