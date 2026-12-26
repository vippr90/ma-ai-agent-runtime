const SIGNALS = Object.freeze([
  { id: "multi_step", weight: 2, pattern: /\b(step[- ]by[- ]step|phase|roadmap|workflow|end[- ]to[- ]end|from .* to .*|triage|pipeline)\b|từng bước|nhiều giai đoạn|quy trình|lộ trình|từ .* đến .*/i },
  { id: "engineering", weight: 2, pattern: /\b(implement|refactor|debug|deploy|architecture|migration|integration|regression|root cause|production|codebase|repository|worker|database|security audit)\b|triển khai|nâng cấp|sửa lỗi|kiến trúc|tích hợp|di chuyển dữ liệu|kiểm thử|bảo mật|mã nguồn|hệ thống/i },
  { id: "decision", weight: 1, pattern: /\b(compare|evaluate|trade[- ]off|strategy|recommend|alternatives|research|investigate|audit|review)\b|so sánh|đánh giá|chiến lược|khuyến nghị|phương án|nghiên cứu|điều tra|kiểm tra toàn bộ/i },
  { id: "risk", weight: 2, pattern: /\b(credentials?|secrets?|permissions?|payment|financial|delete|irreversible|production data|personal data|privacy|security)\b|thông tin đăng nhập|khóa bí mật|phân quyền|thanh toán|tài chính|xóa vĩnh viễn|dữ liệu production|dữ liệu cá nhân|riêng tư|an toàn/i },
  { id: "multiple_outputs", weight: 1, pattern: /\b(report|plan|design|test|verify|document|release|rollback)\b|báo cáo|kế hoạch|thiết kế|kiểm thử|xác minh|tài liệu|phát hành|khôi phục/i }
]);

export function assessTeamNeed(input) {
  if (typeof input !== "string" || !input.trim() || input.trim().length > 5000) {
    return { valid: false, error: "TEAM_OBJECTIVE_INVALID" };
  }
  const objective = input.trim();
  const matches = SIGNALS.filter(signal => signal.pattern.test(objective));
  const score = matches.reduce((total, signal) => total + signal.weight, 0) + (objective.length >= 1200 ? 1 : 0);
  const needsTeam = score >= 3;
  return {
    valid: true,
    mode: needsTeam ? "multi_ai_team" : "single_agent",
    score,
    reasons: matches.map(signal => signal.id),
    threshold: 3,
    rationale: needsTeam
      ? "Objective has multiple engineering, decision, risk or multi-step signals; route through specialist review."
      : "Objective appears bounded; avoid unnecessary multi-model calls and quota use."
  };
}
