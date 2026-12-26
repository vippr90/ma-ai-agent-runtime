import test from "node:test";
import assert from "node:assert/strict";
import { buildTeamMessage, formatTeamTranscript } from "../cloud/worker/src/team-messages.js";

test("team messages assign a bounded role-specific message type", () => {
  const result = buildTeamMessage({
    taskId: "task-1", sequenceNo: 2, agentId: "agent-2",
    role: "analyst", content: "Challenge the evidence.", createdAt: "2026-12-27T00:00:00.000Z"
  });
  assert.equal(result.valid, true);
  assert.equal(result.message.messageType, "critical_challenge");
  assert.equal(result.message.content, "Challenge the evidence.");
});

test("team messages reject unknown roles and incomplete ownership", () => {
  assert.equal(buildTeamMessage({ taskId: "t", sequenceNo: 1, agentId: "a", role: "root", content: "x" }).error, "TEAM_MESSAGE_INVALID");
  assert.equal(buildTeamMessage({ taskId: "t", sequenceNo: 0, agentId: "a", role: "worker", content: "x" }).valid, false);
});

test("team message content is bounded and trimmed", () => {
  const result = buildTeamMessage({
    taskId: "t", sequenceNo: 1, agentId: "a", role: "worker", content: "  " + "x".repeat(13000) + "  "
  });
  assert.equal(result.message.content.length, 12000);
});

test("transcript preserves role order and caps total content", () => {
  const transcript = formatTeamTranscript([
    { sequence_no: 1, role: "researcher", message_type: "evidence_brief", content: "Evidence A" },
    { sequence_no: 2, role: "analyst", message_type: "critical_challenge", content: "Challenge B" }
  ]);
  assert.ok(transcript.indexOf("researcher") < transcript.indexOf("analyst"));
  assert.match(transcript, /Evidence A/);
  assert.match(transcript, /Challenge B/);
  assert.ok(formatTeamTranscript([{ role: "worker", content: "x".repeat(30000) }], 1000).length <= 1000);
});
