import { AgentRuntime, ToolRegistry, PolicyEngine } from "../src/index.js";

const tools = new ToolRegistry();
tools.register({
  name: "calculate",
  description: "Multiply two numbers",
  inputSchema: { type: "object", required: ["a", "b"] },
  execute: ({ a, b }) => ({ value: a * b })
});

const runtime = new AgentRuntime({
  tools,
  policy: new PolicyEngine({ mode: "open" }),
  onEvent: (event) => console.log("[audit]", event.type, event.tool ?? "")
});

const result = await runtime.run({
  taskId: "demo-001",
  steps: [{ tool: "calculate", input: { a: 6, b: 7 } }]
});
console.log(JSON.stringify(result, null, 2));
