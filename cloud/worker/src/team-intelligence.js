const ROLE_SIGNALS = Object.freeze({
  researcher: /evidence|source|citation|verified|fact|assumption|unknown|research|bằng chứng|nguồn|xác minh|giả định|chưa rõ/i,
  analyst: /challenge|contradiction|gap|alternative|objection|risk|question|counter|mâu thuẫn|lỗ hổng|phản biện|rủi ro|câu hỏi/i,
  worker: /deliverable|implemented|implementation|test|verified|rollback|completed|output|triển khai|kiểm thử|xác minh|khôi phục|kết quả/i,
  supervisor: /adjudicat|recommend|unresolved|verification|risk|limitation|uncertainty|khuyến nghị|chưa giải quyết|xác minh|rủi ro|giới hạn|không chắc/i
});

const EVIDENCE_SIGNAL = /evidence|source|citation|verified|test result|log|documentation|bằng chứng|nguồn|kiểm thử|nhật ký|tài liệu/i;
const UNCERTAINTY_SIGNAL = /unknown|uncertain|assumption|not verified|not verifiable|unresolved|limitation|chưa rõ|không chắc|giả định|chưa xác minh|chưa thể xác minh|chưa giải quyết|giới hạn/i;
const RISK_SIGNAL = /risk|security|privacy|cost|quota|rollback|failure|rủi ro|bảo mật|riêng tư|chi phí|hạn mức|khôi phục|thất bại/i;

function boundedText(value) {
  return typeof value === "string" ? value.slice(0, 12000) : "";
}

/**
 * Deterministic coverage diagnostics only. This does not assess factual truth,
 * model competence, or whether cited evidence is genuine.
 */
export function evaluateTeamIntelligence({ task, messages, steps } = {}) {
  const safeMessages = Array.isArray(messages) ? messages.slice(0, 8) : [];
  const safeSteps = Array.isArray(steps) ? steps.slice(0, 6) : [];
  const roleCoverage = {};
  for (const role of Object.keys(ROLE_SIGNALS)) {
    const entries = safeMessages.filter(item => item?.role === role && boundedText(item.content).trim());
    const combined = entries.map(item => boundedText(item.content)).join("\n");
    roleCoverage[role] = {
      turns: entries.length,
      present: entries.length > 0,
      signalDetected: entries.length > 0 && ROLE_SIGNALS[role].test(combined)
    };
  }

  const combinedText = safeMessages.map(item => boundedText(item?.content)).join("\n");
  const analystGate = safeMessages.find(item => item?.role === "analyst" && Number(item.sequence_no) === 2);
  const gateText = boundedText(analystGate?.content);
  const debateDecision = /MA_DEBATE_DECISION\\s*:\\s*CONTINUE\\b/i.test(gateText)
    ? "continue" : /MA_DEBATE_DECISION\\s*:\\s*PROCEED\\b/i.test(gateText) ? "proceed" : "missing_or_unrecognized";
  const completedSteps = safeSteps.filter(item => item?.status === "completed").length;
  const failedSteps = safeSteps.filter(item => item?.status === "failed" || item?.status === "blocked").length;
  const skippedOptionalSteps = safeSteps.filter(item => item?.error_code === "DEBATE_SKIPPED_ADAPTIVE_GATE").length;
  const warnings = [];
  for (const [role, coverage] of Object.entries(roleCoverage)) {
    if (!coverage.present) warnings.push("MISSING_" + role.toUpperCase() + "_CONTRIBUTION");
    else if (!coverage.signalDetected) warnings.push("LOW_" + role.toUpperCase() + "_SIGNAL_COVERAGE");
  }
  if (!EVIDENCE_SIGNAL.test(combinedText)) warnings.push("NO_EXPLICIT_EVIDENCE_SIGNAL");
  if (!UNCERTAINTY_SIGNAL.test(combinedText)) warnings.push("NO_EXPLICIT_UNCERTAINTY_SIGNAL");
  if (!RISK_SIGNAL.test(combinedText)) warnings.push("NO_EXPLICIT_RISK_SIGNAL");
  if (debateDecision === "missing_or_unrecognized") warnings.push("ADAPTIVE_DEBATE_DECISION_NOT_RECOGNIZED");
  if (failedSteps) warnings.push("TASK_HAS_FAILED_OR_BLOCKED_STEPS");

  return {
    taskId: typeof task?.id === "string" ? task.id : null,
    taskStatus: typeof task?.status === "string" ? task.status : "unknown",
    assessmentType: "deterministic_coverage_diagnostics",
    truthAssessment: "not_performed",
    modelCallsAdded: 0,
    steps: { total: safeSteps.length, completed: completedSteps, failedOrBlocked: failedSteps, skippedOptionalDebate: skippedOptionalSteps },
    debate: { decision: debateDecision, optionalExchangeObserved: safeMessages.some(item => Number(item?.sequence_no) === 3 || Number(item?.sequence_no) === 4) },
    roleCoverage,
    signals: {
      evidence: EVIDENCE_SIGNAL.test(combinedText),
      uncertainty: UNCERTAINTY_SIGNAL.test(combinedText),
      risk: RISK_SIGNAL.test(combinedText)
    },
    warnings
  };
}
