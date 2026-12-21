#!/usr/bin/env node
// MA DeskDive outbound bridge. Node.js 20+, zero third-party dependencies.
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import readline from "node:readline";
import { ensureResidentDaemon } from "./resident-daemon.mjs";

const baseUrl = (process.env.MA_DESKTOP_BRIDGE_URL || "").replace(/\/$/, "");
const token = process.env.MA_DESKTOP_BRIDGE_TOKEN || "";
const binary = process.env.DESKDIVE_BIN || "deskdive";
const flauiBinary = process.env.FLAUI_MCP_BIN || "";
const pollMs = Math.max(750, Number(process.env.MA_DESKTOP_BRIDGE_POLL_MS || 3000));
if (!/^https:\/\//i.test(baseUrl) || !token.startsWith("ma_desktop_")) {
  console.error("Set MA_DESKTOP_BRIDGE_URL (https://...) and MA_DESKTOP_BRIDGE_TOKEN.");
  process.exit(2);
}

let child, nextId = 1, pending = new Map(), stopped = false, mcpReady = false;
let semanticChild, semanticNextId = 1, semanticPending = new Map(), semanticReady = false;
let semanticToolNames = [];
let daemonReady = false;
let daemonInitPromise = null;
function startMcp() {
  child = spawn(binary, ["mcp", "--headless"], { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
  const lines = readline.createInterface({ input: child.stdout });
  lines.on("line", line => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message.id !== undefined && pending.has(message.id)) {
      const resolve = pending.get(message.id);
      pending.delete(message.id);
      resolve(message);
    }
  });
  child.on("exit", () => {
    mcpReady = false;
    for (const resolve of pending.values()) resolve({ error: { message: "DeskDive MCP process exited" } });
    pending.clear();
    child = null;
  });
  return child;
}
function startSemanticMcp() {
  if (!flauiBinary) throw new Error("FLAUI_MCP_NOT_INSTALLED");
  semanticChild = spawn(flauiBinary, [], { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
  const lines = readline.createInterface({ input: semanticChild.stdout });
  lines.on("line", line => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message.id !== undefined && semanticPending.has(message.id)) {
      const resolve = semanticPending.get(message.id);
      semanticPending.delete(message.id);
      resolve(message);
    }
  });
  semanticChild.on("exit", () => {
    semanticReady = false;
    for (const resolve of semanticPending.values()) resolve({ error: { message: "FlaUI MCP process exited" } });
    semanticPending.clear();
    semanticChild = null;
  });
}
function semanticRpc(method, params) {
  if (!semanticChild) startSemanticMcp();
  const id = semanticNextId++;
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { semanticPending.delete(id); reject(new Error("FLAUI_MCP_TIMEOUT")); }, 45_000);
    semanticPending.set(id, message => { clearTimeout(timeout); resolve(message); });
    semanticChild.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) }) + "\n", error => {
      if (error) { clearTimeout(timeout); semanticPending.delete(id); reject(error); }
    });
  });
}
async function initializeSemanticMcp() {
  const response = await semanticRpc("initialize", {
    protocolVersion: "2024-11-05", capabilities: {},
    clientInfo: { name: "ma-semantic-desktop-bridge", version: "0.1.0" }
  });
  if (response.error) throw new Error(response.error.message || "FlaUI MCP initialize failed");
  if (semanticChild) semanticChild.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
  const listed = await semanticRpc("tools/list", {});
  if (listed.error) throw new Error("FLAUI_TOOLS_LIST_FAILED: " + (listed.error.message || "unknown"));
  semanticToolNames = Array.isArray(listed.result?.tools) ? listed.result.tools.map(item => item?.name).filter(name => typeof name === "string") : [];
  console.log("FlaUI MCP advertised tools: " + semanticToolNames.join(", "));
  if (!semanticToolNames.length) throw new Error("FLAUI_NO_TOOLS_ADVERTISED");
  semanticReady = true;
}
async function callSemanticTool(tool, args) {
  if (!semanticReady) await initializeSemanticMcp();
  const actualName = semanticToolNames.includes(tool) ? tool :
    semanticToolNames.find(name => name.toLowerCase() === tool.toLowerCase()) ||
    semanticToolNames.find(name => name.toLowerCase().endsWith("." + tool.toLowerCase()));
  if (!actualName) throw new Error("FLAUI_TOOL_NOT_ADVERTISED: " + tool + "; available=" + semanticToolNames.join(", "));
  const response = await semanticRpc("tools/call", { name: actualName, arguments: args });
  if (response.error) throw new Error(response.error.message || "FlaUI tool failed");
  return response.result;
}
function runDeskDiveCli(args, timeoutMs = 20_000) {
  return new Promise(resolve => {
    let stdout = "", stderr = "", settled = false;
    let timer;
    const finish = result => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    let proc;
    try {
      proc = spawn(binary, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    } catch (error) {
      finish({ code: null, stdout, stderr: String(error.message || error) });
      return;
    }
    timer = setTimeout(() => {
      proc.kill();
      finish({ code: null, stdout, stderr: (stderr + " CLI_TIMEOUT").slice(-4000) });
    }, timeoutMs);
    proc.stdout.setEncoding("utf8");
    proc.stderr.setEncoding("utf8");
    proc.stdout.on("data", chunk => { stdout = (stdout + chunk).slice(-12000); });
    proc.stderr.on("data", chunk => { stderr = (stderr + chunk).slice(-4000); });
    proc.on("error", error => finish({ code: null, stdout, stderr: String(error.message || error) }));
    proc.on("close", code => finish({ code, stdout, stderr }));
  });
}
async function ensureDeskDiveDaemon() {
  if (daemonReady) return;
  if (!daemonInitPromise) {
    daemonInitPromise = ensureResidentDaemon({
      runCli: runDeskDiveCli,
      sleepFn: sleep,
      log: message => console.log(message)
    }).then(() => { daemonReady = true; });
  }
  try { await daemonInitPromise; }
  finally { daemonInitPromise = null; }
}
function rpc(method, params) {
  if (!child) startMcp();
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { pending.delete(id); reject(new Error("MCP_TIMEOUT")); }, 45_000);
    pending.set(id, message => { clearTimeout(timeout); resolve(message); });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) }) + "\n", error => {
      if (error) { clearTimeout(timeout); pending.delete(id); reject(error); }
    });
  });
}
async function initialize() {
  await ensureDeskDiveDaemon();
  const result = await rpc("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "ma-desktop-bridge", version: "0.1.0" } });
  if (result.error) throw new Error(result.error.message || "MCP initialize failed");
  if (child) child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
  mcpReady = true;
}
async function callTool(tool, args) {
  if (tool.startsWith("windows_")) return callSemanticTool(tool, args);
  if (!mcpReady) await initialize();
  const response = await rpc("tools/call", { name: tool, arguments: args });
  if (response.error) throw new Error(response.error.message || "MCP tool failed");
  return response.result;
}
async function api(path, init = {}) {
  const response = await fetch(baseUrl + path, { ...init, headers: { authorization: "Bearer " + token, "content-type": "application/json", ...(init.headers || {}) } });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Bridge API HTTP " + response.status);
  return data;
}
async function saveObservation(commandId, result, allowDownscaleRetry = true) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  const imageBlock = blocks.find(item => item?.type === "image" && item?.mimeType === "image/jpeg" && typeof item.data === "string");
  if (!imageBlock) return result;
  const textBlock = blocks.find(item => item?.type === "text" && typeof item.text === "string");
  let metadata = {};
  if (textBlock) { try { metadata = JSON.parse(textBlock.text); } catch { metadata = { description: textBlock.text.slice(0, 2000) }; } }
  let saved;
  try {
    saved = await api("/api/desktop-bridge/agent/observation", {
      method: "POST",
      body: JSON.stringify({ commandId, mimeType: imageBlock.mimeType, data: imageBlock.data, metadata })
    });
  } catch (error) {
    if (error.message !== "IMAGE_TOO_LARGE" || !allowDownscaleRetry) throw error;
    const smaller = await callTool("desktop_observe", { max_size: [640, 480] });
    return saveObservation(commandId, smaller, false);
  }
  const compact = blocks.filter(item => item?.type !== "image");
  compact.push({ type: "text", text: JSON.stringify({ visualObservation: saved.observation }) });
  return { ...result, content: compact, visualObservation: saved.observation };
}
// DeskDive v0.4.x intentionally exposes MCP session_resume as a read-only
// status check. Use the official, narrowly-scoped CLI command for an explicit
// operator Resume request; never expose arbitrary process execution remotely.
async function resumeSessionViaCli() {
  const result = await runDeskDiveCli(["--json", "session", "resume"], 20_000);
  if (result.code !== 0) {
    const detail = (result.stderr || result.stdout || "exit " + result.code)
      .replace(/[\x00-\x1f\x7f]/g, " ").slice(0, 500);
    throw new Error("DESKDIVE_SESSION_RESUME_FAILED: " + detail);
  }
  let parsed = null;
  try { parsed = result.stdout.trim() ? JSON.parse(result.stdout.trim()) : null; } catch { /* bounded raw output below */ }
  return { exitCode: result.code, response: parsed ?? result.stdout.trim().slice(0, 4000) };
}

async function run() {
  console.log("MA DeskDive Bridge connected in outbound-poll mode.");
  console.log("MA_DESKTOP_BRIDGE_AGENT_SHA256=" + (process.env.MA_DESKTOP_BRIDGE_AGENT_SHA256 || "unknown"));
  while (!stopped) {
    try {
      const data = await api("/api/desktop-bridge/agent/next");
      if (!data.command) { await sleep(pollMs); continue; }
      const command = data.command;
      try {
        const args = { ...(command.arguments || {}) };
        if (command.tool === "desktop_observe" && !args.max_size) args.max_size = [800, 600];
        let result;
        if (command.tool === "session_resume") {
          // This branch is reachable only through the existing allowlisted
          // session_resume command. Arguments are intentionally ignored.
          const cli = await resumeSessionViaCli();
          const verification = await callTool("session_status", {});
          result = {
            content: [{ type: "text", text: JSON.stringify({ cli, verification }) }],
            structuredContent: { cli, verification },
            isError: false
          };
        } else {
          result = await callTool(command.tool, args);
        }
        if (command.tool === "desktop_observe") result = await saveObservation(command.id, result);
        await api("/api/desktop-bridge/agent/result", { method: "POST", body: JSON.stringify({ id: command.id, status: "completed", result }) });
        console.log("Completed", command.tool, command.id);
      } catch (error) {
        await api("/api/desktop-bridge/agent/result", { method: "POST", body: JSON.stringify({ id: command.id, status: "failed", result: { error: String(error.message || error).slice(0, 500) } }) });
      }
    } catch (error) {
      console.error("Bridge connection issue:", error.message);
      await sleep(Math.min(15_000, pollMs * 4));
    }
  }
}
process.on("SIGINT", () => { stopped = true; child?.kill(); semanticChild?.kill(); });
process.on("SIGTERM", () => { stopped = true; child?.kill(); semanticChild?.kill(); });
run().catch(error => { console.error(error); process.exit(1); });
