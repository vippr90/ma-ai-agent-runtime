const MESSAGE_TYPES = Object.freeze({
  researcher: "evidence_brief",
  analyst: "critical_challenge",
  worker: "implementation_response",
  supervisor: "supervisor_adjudication"
});

export function buildTeamMessage({ taskId, sequenceNo, agentId, role, content, createdAt }) {
  if (typeof taskId !== "string" || !taskId || !Number.isInteger(sequenceNo) || sequenceNo < 1 ||
      typeof agentId !== "string" || !agentId || !Object.hasOwn(MESSAGE_TYPES, role) ||
      typeof content !== "string" || !content.trim()) {
    return { valid: false, error: "TEAM_MESSAGE_INVALID" };
  }
  return {
    valid: true,
    message: {
      taskId,
      sequenceNo,
      agentId,
      role,
      messageType: MESSAGE_TYPES[role],
      content: content.trim().slice(0, 12000),
      createdAt: typeof createdAt === "string" ? createdAt : new Date().toISOString()
    }
  };
}

export function formatTeamTranscript(messages, maxCharacters = 24000) {
  if (!Array.isArray(messages)) return "";
  const bounded = Math.max(1000, Math.min(32000, Number.isInteger(maxCharacters) ? maxCharacters : 24000));
  const entries = messages.slice(0, 8).map(message => {
    const role = String(message.role || "unknown").slice(0, 32);
    const kind = String(message.message_type || message.messageType || "team_message").slice(0, 48);
    const sequence = Number.isInteger(message.sequence_no) ? message.sequence_no : Number(message.sequenceNo) || 0;
    const content = String(message.content || "").slice(0, 12000);
    return "[Step " + sequence + " | " + role + " | " + kind + "]\n" + content;
  });
  return entries.join("\n\n---\n\n").slice(0, bounded);
}
