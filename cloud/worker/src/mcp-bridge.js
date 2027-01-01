const PROTOCOL_VERSIONS = new Set(["2025-11-25", "2025-06-18", "2025-03-26"]);
const MAX_BODY_BYTES = 64 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const TOOLS = Object.freeze([
  {
    name: "ma_team_dispatch",
    description: "Giao một mục tiêu công việc cho đội AI chuyên môn của MA Core. Công việc được đưa vào hàng đợi Cloud; không bảo đảm hoàn tất ngay trong lần gọi này.",
    inputSchema: {
      type: "object",
      properties: {
        objective: { type: "string", minLength: 1, maxLength: 5000 },
        title: { type: "string", maxLength: 200 },
        description: { type: "string", maxLength: 5000 }
      },
      required: ["objective"],
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "ma_tasks_list",
    description: "Liệt kê tối đa 100 công việc MA Core gần đây.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "ma_task_get",
    description: "Đọc trạng thái, các bước và kết quả của một công việc MA Core.",
    inputSchema: {
      type: "object",
      properties: { taskId: { type: "string", pattern: "^[0-9a-f-]{36}$" } },
      required: ["taskId"],
      additionalProperties: false
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "ma_task_messages",
    description: "Đọc bản ghi hội thoại giữa các agent trong một công việc nhóm.",
    inputSchema: {
      type: "object",
      properties: { taskId: { type: "string", pattern: "^[0-9a-f-]{36}$" } },
      required: ["taskId"],
      additionalProperties: false
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "ma_memory_search",
    description: "Tìm ký ức dài hạn của MA Core theo ngữ nghĩa tiếng Việt hoặc đa ngôn ngữ.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", minLength: 2, maxLength: 200 },
        category: { type: "string", maxLength: 80 },
        limit: { type: "integer", minimum: 1, maximum: 20 }
      },
      required: ["query"],
      additionalProperties: false
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "ma_team_intelligence",
    description: "Đọc báo cáo đánh giá và kiểm chứng quá trình cộng tác của đội AI cho một công việc.",
    inputSchema: {
      type: "object",
      properties: { taskId: { type: "string", pattern: "^[0-9a-f-]{36}$" } },
      required: ["taskId"],
      additionalProperties: false
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "ma_mcp_tools_list",
    description: "Liệt kê các công cụ MCP bên ngoài đã được MA duyệt, kết nối và cấp quyền chỉ đọc.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "ma_mcp_tool_call",
    description: "Gọi một công cụ MCP bên ngoài chỉ khi máy chủ và công cụ đã được MA duyệt riêng, công cụ được xác nhận chỉ đọc và tham số hợp lệ theo schema.",
    inputSchema: {
      type: "object",
      properties: {
        serverName: { type: "string", minLength: 3, maxLength: 180 },
        version: { type: "string", minLength: 1, maxLength: 80 },
        toolName: { type: "string", minLength: 1, maxLength: 128 },
        arguments: { type: "object" }
      },
      required: ["serverName", "version", "toolName", "arguments"],
      additionalProperties: false
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  }
]);

async function readBodyLimited(request) {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

function response(data, status = 200, protocolVersion) {
  const headers = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
  if (protocolVersion) headers["MCP-Protocol-Version"] = protocolVersion;
  return new Response(JSON.stringify(data), { status, headers });
}

function rpcError(id, code, message, status = 200) {
  return response({ jsonrpc: "2.0", id, error: { code, message } }, status);
}

function isValidRpcId(id) {
  return typeof id === "string" || (typeof id === "number" && Number.isFinite(id));
}

function validateArguments(name, args) {
  if (!args || typeof args !== "object" || Array.isArray(args)) return false;
  if (name === "ma_team_dispatch") {
    return typeof args.objective === "string" && args.objective.trim().length > 0
      && args.objective.length <= 5000
      && (args.title === undefined || (typeof args.title === "string" && args.title.length <= 200))
      && (args.description === undefined || (typeof args.description === "string" && args.description.length <= 5000))
      && Object.keys(args).every(key => ["objective", "title", "description"].includes(key));
  }
  if (name === "ma_tasks_list") return Object.keys(args).length === 0;
  if (name === "ma_memory_search") {
    return typeof args.query === "string" && args.query.trim().length >= 2 && args.query.length <= 200
      && (args.category === undefined || (typeof args.category === "string" && args.category.length <= 80))
      && (args.limit === undefined || (Number.isInteger(args.limit) && args.limit >= 1 && args.limit <= 20))
      && Object.keys(args).every(key => ["query", "category", "limit"].includes(key));
  }
  if (["ma_task_get", "ma_task_messages", "ma_team_intelligence"].includes(name)) {
    return Object.keys(args).length === 1 && typeof args.taskId === "string" && UUID.test(args.taskId);
  }
  if (name === "ma_mcp_tools_list") return Object.keys(args).length === 0;
  if (name === "ma_mcp_tool_call") {
    return Object.keys(args).every(key => ["serverName", "version", "toolName", "arguments"].includes(key))
      && typeof args.serverName === "string" && args.serverName.length >= 3 && args.serverName.length <= 180
      && typeof args.version === "string" && args.version.length >= 1 && args.version.length <= 80
      && typeof args.toolName === "string" && args.toolName.length >= 1 && args.toolName.length <= 128
      && args.arguments && typeof args.arguments === "object" && !Array.isArray(args.arguments)
      && new TextEncoder().encode(JSON.stringify(args.arguments)).byteLength <= 16 * 1024;
  }
  return false;
}

async function toolCall(name, args, requestId, identity, callApi) {
  if (!TOOLS.some(tool => tool.name === name)) {
    return { content: [{ type: "text", text: JSON.stringify({ error: "UNKNOWN_TOOL" }) }], isError: true };
  }
  if (!validateArguments(name, args)) {
    return { content: [{ type: "text", text: JSON.stringify({ error: "INVALID_TOOL_ARGUMENTS" }) }], isError: true };
  }

  let path = "/api/tasks";
  let method = "GET";
  let body;
  if (name === "ma_team_dispatch") {
    path = "/api/team/dispatch";
    method = "POST";
    body = args;
  } else if (name === "ma_task_get") {
    path += "/" + args.taskId;
  } else if (name === "ma_task_messages") {
    path += "/" + args.taskId + "/messages";
  } else if (name === "ma_team_intelligence") {
    path = "/api/team/intelligence/" + args.taskId;
  } else if (name === "ma_memory_search") {
    const params = new URLSearchParams({ q: args.query.trim(), limit: String(args.limit ?? 10) });
    if (args.category) params.set("category", args.category);
    path = "/api/memory/search?" + params.toString();
  } else if (name === "ma_mcp_tools_list") {
    path = "/api/mcp/tools";
  } else if (name === "ma_mcp_tool_call") {
    path = "/api/mcp/tools/call";
    method = "POST";
    body = args;
  }

  const idempotencyKey = name === "ma_team_dispatch"
    ? "mcp-" + identity.agentId + "-" + String(requestId).replace(/[^A-Za-z0-9._:-]/g, "_").slice(0, 48)
    : undefined;
  const result = await callApi(path, method, body, idempotencyKey);
  const payload = await result.json().catch(() => ({ error: "INVALID_API_RESPONSE" }));
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
    isError: !result.ok
  };
}

/**
 * Stateless Streamable HTTP JSON-RPC endpoint. It deliberately exposes only a
 * fixed allowlist of memory and task/team tools and requires a supervisor credential with
 * both delegated task scopes. It never accepts or forwards an admin secret.
 */
export async function handleMcpBridge(request, env, { authenticateAgent, hasScope, callApi }) {
  if (request.method !== "POST") {
    return response({ error: "Method not allowed" }, 405);
  }
  if (!(request.headers.get("content-type") || "").toLowerCase().includes("application/json")) {
    return response({ error: "Content-Type must be application/json" }, 415);
  }

  const identity = await authenticateAgent(request, env);
  if (!identity) return response({ error: "Unauthorized" }, 401);
  if (identity.role !== "supervisor" || !hasScope(identity, "tasks:dispatch") || !hasScope(identity, "tasks:read")) {
    return response({ error: "Supervisor task bridge scopes required" }, 403);
  }

  const declaredLength = Number(request.headers.get("content-length") || 0);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) return response({ error: "Request body too large" }, 413);
  const raw = await readBodyLimited(request);
  if (raw === null) return response({ error: "Request body too large" }, 413);

  let message;
  try { message = JSON.parse(raw); }
  catch { return rpcError(null, -32700, "Parse error", 400); }
  if (!message || typeof message !== "object" || Array.isArray(message) || message.jsonrpc !== "2.0"
      || typeof message.method !== "string" || (message.id !== undefined && !isValidRpcId(message.id))) {
    return rpcError(message?.id ?? null, -32600, "Invalid Request", 400);
  }

  const isNotification = message.id === undefined;
  const protocolHeader = request.headers.get("MCP-Protocol-Version");
  if (protocolHeader && !PROTOCOL_VERSIONS.has(protocolHeader)) {
    return rpcError(message.id ?? null, -32600, "Unsupported MCP protocol version", 400);
  }

  if (message.method === "notifications/initialized" || message.method.startsWith("notifications/")) {
    return new Response(null, { status: 202, headers: { "cache-control": "no-store" } });
  }
  if (isNotification) return new Response(null, { status: 202 });

  if (message.method === "initialize") {
    const requested = message.params?.protocolVersion;
    const protocolVersion = PROTOCOL_VERSIONS.has(requested) ? requested : "2025-06-18";
    return response({
      jsonrpc: "2.0",
      id: message.id,
      result: {
        protocolVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "ma-core-mcp-bridge", version: "1.0.0" },
        instructions: "MA Core bridge. Search long-term memory, dispatch work to the specialist team, and inspect task progress/results. Dispatch creates queued work; it does not guarantee immediate completion."
      }
    }, 200, protocolVersion);
  }
  if (message.method === "ping") {
    return response({ jsonrpc: "2.0", id: message.id, result: {} }, 200, protocolHeader);
  }
  if (message.method === "tools/list") {
    return response({ jsonrpc: "2.0", id: message.id, result: { tools: TOOLS } }, 200, protocolHeader);
  }
  if (message.method === "tools/call") {
    const name = message.params?.name;
    const args = message.params?.arguments ?? {};
    try {
      if (name === "ma_memory_search" && !hasScope(identity, "memory:read")) {
        return response({ jsonrpc: "2.0", id: message.id, result: { content: [{ type: "text", text: JSON.stringify({ error: "MEMORY_READ_SCOPE_REQUIRED" }) }], isError: true } }, 200, protocolHeader);
      }
      if (["ma_mcp_tools_list", "ma_mcp_tool_call"].includes(name) && !hasScope(identity, "tools:invoke")) {
        return response({ jsonrpc: "2.0", id: message.id, result: { content: [{ type: "text", text: JSON.stringify({ error: "TOOLS_INVOKE_SCOPE_REQUIRED" }) }], isError: true } }, 200, protocolHeader);
      }
      const result = await toolCall(name, args, message.id, identity, callApi);
      return response({ jsonrpc: "2.0", id: message.id, result }, 200, protocolHeader);
    } catch {
      return response({
        jsonrpc: "2.0",
        id: message.id,
        result: { content: [{ type: "text", text: JSON.stringify({ error: "MA_CORE_TOOL_FAILED" }) }], isError: true }
      }, 200, protocolHeader);
    }
  }
  return rpcError(message.id, -32601, "Method not found");
}
