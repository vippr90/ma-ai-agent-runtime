import test from "node:test";
import assert from "node:assert/strict";
import { MAChatRoom, handleChatRoom } from "./chat-room.js";

function makeRoom(ai = { run: async (_model, input) => ({ response: input.messages[1].content.includes("AI turn 1") ? "AI A response" : "AI B response" }) }) {
  const values = new Map();
  const ctx = {
    storage: {
      get: async key => values.get(key),
      put: async (key, value) => values.set(key, value),
      delete: async key => values.delete(key)
    },
    waitUntil: promise => { ctx.pending = promise; }
  };
  const room = new MAChatRoom(ctx, { AI: ai });
  return { room, ctx, values };
}

test("room requires a valid identifier and configured Durable Object binding", async () => {
  const invalid = await handleChatRoom(new Request("https://example.test/api/chat-room/bad%20id/messages"), {}, true);
  assert.equal(invalid.status, 400);
  const missing = await handleChatRoom(new Request("https://example.test/api/chat-room/room/messages"), {}, true);
  assert.equal(missing.status, 503);
});

test("chat API requires admin authorization except the ticketed websocket path", async () => {
  const request = new Request("https://example.test/api/chat-room/room/messages");
  const response = await handleChatRoom(request, { MA_CHAT_ROOMS: { idFromName: () => "id", get: () => ({ fetch: async () => new Response("ok") }) } }, false);
  assert.equal(response.status, 401);
});

test("user message is stored and starts bounded AI conversation", async () => {
  const { room, ctx, values } = makeRoom();
  const response = await room.fetch(new Request("https://room.internal/messages", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ content: "Xin chào hai AI" })
  }));
  assert.equal(response.status, 202);
  await ctx.pending;
  const messages = values.get("messages");
  assert.equal(messages[0].sender, "user");
  assert.equal(messages.filter(item => item.sender === "ai-a").length, 6);
  assert.equal(messages.filter(item => item.sender === "ai-b").length, 6);
  assert.equal(values.has("activeRunId"), false);
});

test("stop clears the active run flag", async () => {
  const { room, values } = makeRoom();
  await values.set("activeRunId", "run-1");
  const response = await room.fetch(new Request("https://room.internal/stop", { method: "POST" }));
  assert.equal(response.status, 200);
  assert.equal(values.has("activeRunId"), false);
});

test("invalid or oversized messages are rejected", async () => {
  const { room } = makeRoom();
  const empty = await room.fetch(new Request("https://room.internal/messages", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ content: " " })
  }));
  assert.equal(empty.status, 400);
  const large = await room.fetch(new Request("https://room.internal/messages", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ content: "x".repeat(10001) })
  }));
  assert.equal(large.status, 400);
});

test("a new human message interrupts the active exchange and discards its stale response", async () => {
  let releaseFirst;
  let markFirstStarted;
  const firstStarted = new Promise(resolve => { markFirstStarted = resolve; });
  const firstGate = new Promise(resolve => { releaseFirst = resolve; });
  let calls = 0;
  const ai = {
    run: async (_model, input) => {
      calls += 1;
      if (calls === 1) {
        markFirstStarted();
        await firstGate;
        return { response: "STALE RESPONSE" };
      }
      return { response: "Fresh response" };
    }
  };
  const { room, ctx, values } = makeRoom(ai);
  const post = content => room.fetch(new Request("https://room.internal/messages", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ content })
  }));
  const firstResponse = await post("First topic");
  assert.equal(firstResponse.status, 202);
  const firstRun = ctx.pending;
  await firstStarted;
  const secondResponse = await post("Interrupt with new topic");
  assert.equal(secondResponse.status, 202);
  const secondRun = ctx.pending;
  await secondRun;
  releaseFirst();
  await firstRun;
  const messages = values.get("messages");
  assert.equal(messages.some(item => item.content === "STALE RESPONSE"), false);
  assert.equal(messages.some(item => item.content === "Interrupt with new topic"), true);
  assert.equal(values.has("activeRunId"), false);
});
