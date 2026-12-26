/** Descriptive metrics from explicitly administrator-verified task outcomes only. */
export function summarizeAgentPerformance(rows = []) {
  const agents = (Array.isArray(rows) ? rows : []).slice(0, 100).map(row => {
    const total = Math.max(0, Number(row.verified_outcomes || 0));
    const successes = Math.max(0, Number(row.successes || 0));
    return {
      agentId: String(row.agent_id || ""), name: String(row.name || ""),
      role: String(row.role || ""), status: String(row.status || "unknown"),
      verifiedOutcomes: total, successes,
      partials: Math.max(0, Number(row.partials || 0)),
      failures: Math.max(0, Number(row.failures || 0)),
      successRate: total ? Number((successes / total).toFixed(4)) : null,
      sampleAdequacy: total >= 5 ? "minimum_sample_reached" : "insufficient_sample",
      lastVerifiedAt: row.last_verified_at || null
    };
  });
  return { assessmentType: "human_verified_outcome_metrics", automaticReassignment: false,
    autonomousLearning: false,
    note: "Metrics include only outcomes explicitly verified by an administrator. Small samples are not reliable evidence of agent quality.",
    agents };
}
