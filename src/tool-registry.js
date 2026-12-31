import { ToolNotFoundError, MAError } from "./errors.js";

const SCHEMA_KEYS = new Set([
  "type", "properties", "required", "additionalProperties", "enum", "const",
  "minLength", "maxLength", "minimum", "maximum", "minItems", "maxItems", "items"
]);
const SCHEMA_TYPES = new Set(["object", "array", "string", "number", "integer", "boolean", "null"]);

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

function assertSupportedSchema(schema, path = "$") {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) {
    throw new MAError(`Invalid input schema at ${path}`, "INVALID_TOOL_SCHEMA", { path });
  }
  for (const key of Object.keys(schema)) {
    if (!SCHEMA_KEYS.has(key)) throw new MAError(`Unsupported input schema keyword: ${key}`, "INVALID_TOOL_SCHEMA", { path, keyword: key });
  }
  if (schema.type !== undefined && !SCHEMA_TYPES.has(schema.type)) {
    throw new MAError(`Unsupported input schema type at ${path}`, "INVALID_TOOL_SCHEMA", { path });
  }
  for (const key of ["minLength", "maxLength", "minItems", "maxItems"]) {
    if (schema[key] !== undefined && (!Number.isInteger(schema[key]) || schema[key] < 0)) {
      throw new MAError(`Invalid ${key} at ${path}`, "INVALID_TOOL_SCHEMA", { path, keyword: key });
    }
  }
  for (const key of ["minimum", "maximum"]) {
    if (schema[key] !== undefined && (typeof schema[key] !== "number" || !Number.isFinite(schema[key]))) {
      throw new MAError(`Invalid ${key} at ${path}`, "INVALID_TOOL_SCHEMA", { path, keyword: key });
    }
  }
  if (schema.minLength !== undefined && schema.maxLength !== undefined && schema.minLength > schema.maxLength) {
    throw new MAError(`Contradictory string bounds at ${path}`, "INVALID_TOOL_SCHEMA", { path });
  }
  if (schema.minItems !== undefined && schema.maxItems !== undefined && schema.minItems > schema.maxItems) {
    throw new MAError(`Contradictory array bounds at ${path}`, "INVALID_TOOL_SCHEMA", { path });
  }
  if (schema.minimum !== undefined && schema.maximum !== undefined && schema.minimum > schema.maximum) {
    throw new MAError(`Contradictory numeric bounds at ${path}`, "INVALID_TOOL_SCHEMA", { path });
  }
  if (schema.properties !== undefined) {
    if (!schema.properties || typeof schema.properties !== "object" || Array.isArray(schema.properties)) {
      throw new MAError(`Invalid properties at ${path}`, "INVALID_TOOL_SCHEMA", { path });
    }
    for (const [key, child] of Object.entries(schema.properties)) assertSupportedSchema(child, `${path}.properties.${key}`);
  }
  if (schema.required !== undefined && (!Array.isArray(schema.required) || schema.required.some(key => typeof key !== "string") || new Set(schema.required).size !== schema.required.length)) {
    throw new MAError(`Invalid required list at ${path}`, "INVALID_TOOL_SCHEMA", { path });
  }
  if (schema.items !== undefined) assertSupportedSchema(schema.items, `${path}.items`);
  if (schema.enum !== undefined && (!Array.isArray(schema.enum) || schema.enum.length === 0)) {
    throw new MAError(`Invalid enum at ${path}`, "INVALID_TOOL_SCHEMA", { path });
  }
  if (schema.additionalProperties !== undefined && typeof schema.additionalProperties !== "boolean") {
    throw new MAError(`additionalProperties must be boolean at ${path}`, "INVALID_TOOL_SCHEMA", { path });
  }
}

function matchesType(value, type) {
  if (type === "null") return value === null;
  if (type === "array") return Array.isArray(value);
  if (type === "object") return value !== null && typeof value === "object" && !Array.isArray(value);
  if (type === "integer") return Number.isInteger(value);
  if (type === "number") return typeof value === "number" && Number.isFinite(value);
  return typeof value === type;
}

function validateValue(schema, value, path) {
  if (schema.type && !matchesType(value, schema.type)) return `${path} must be ${schema.type}`;
  if (schema.const !== undefined && !Object.is(value, schema.const)) return `${path} must equal its configured constant`;
  if (schema.enum && !schema.enum.some(item => JSON.stringify(item) === JSON.stringify(value))) return `${path} is not an allowed value`;
  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) return `${path} is shorter than the minimum length`;
    if (schema.maxLength !== undefined && value.length > schema.maxLength) return `${path} exceeds the maximum length`;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    if (schema.minimum !== undefined && value < schema.minimum) return `${path} is below the minimum`;
    if (schema.maximum !== undefined && value > schema.maximum) return `${path} exceeds the maximum`;
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) return `${path} has too few items`;
    if (schema.maxItems !== undefined && value.length > schema.maxItems) return `${path} has too many items`;
    if (schema.items) {
      for (let i = 0; i < value.length; i++) {
        const error = validateValue(schema.items, value[i], `${path}[${i}]`);
        if (error) return error;
      }
    }
  }
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    for (const key of schema.required || []) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) return `${path}.${key} is required`;
    }
    const properties = schema.properties || {};
    for (const [key, childValue] of Object.entries(value)) {
      if (!Object.prototype.hasOwnProperty.call(properties, key)) {
        if (schema.additionalProperties === false) return `${path}.${key} is not allowed`;
        continue;
      }
      const error = validateValue(properties[key], childValue, `${path}.${key}`);
      if (error) return error;
    }
  }
  return null;
}

export function validateToolInput(inputSchema = {}, input = {}) {
  const error = validateValue(inputSchema, input, "$input");
  return error ? { valid: false, error } : { valid: true };
}

export class ToolRegistry {
  #tools = new Map();

  register({ name, description = "", inputSchema = {}, execute, tags = [] }) {
    if (!name || typeof name !== "string") throw new MAError("Tool name is required", "INVALID_TOOL");
    if (this.#tools.has(name)) throw new MAError(`Tool already registered: ${name}`, "DUPLICATE_TOOL");
    if (typeof execute !== "function") throw new MAError("Tool execute must be a function", "INVALID_TOOL");
    let schema;
    try { schema = JSON.parse(JSON.stringify(inputSchema)); }
    catch { throw new MAError("Tool input schema must be JSON-serializable", "INVALID_TOOL_SCHEMA"); }
    assertSupportedSchema(schema);
    if (!Array.isArray(tags) || tags.some(tag => typeof tag !== "string")) throw new MAError("Tool tags must be strings", "INVALID_TOOL");
    deepFreeze(schema);
    this.#tools.set(name, Object.freeze({ name, description, inputSchema: schema, execute, tags: [...tags] }));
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
