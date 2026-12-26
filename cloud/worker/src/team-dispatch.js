const TEAM_SEQUENCE = Object.freeze([
  {
    role: "researcher",
    instruction: "RESEARCH PHASE / EVIDENCE BRIEF. Investigate the objective using the available context and evidence. Separate verified facts, assumptions, unknowns and source-quality limits. Return concise findings and concrete evidence. Anticipate reasonable objections and identify evidence that could disprove your findings. Do not invent browsing, tests or actions."
  },
  {
    role: "analyst",
    dependsOn: [1],
    instruction: "ANALYSIS PHASE / CRITICAL CHALLENGE. Read the shared team conversation, especially the researcher evidence brief. Identify gaps, contradictions, alternatives and dependencies; explicitly challenge weak assumptions and state what evidence would change your view."
  },
  {
    role: "worker",
    dependsOn: [1, 2],
    instruction: "EXECUTION-DESIGN PHASE / RESPONSE TO CHALLENGE. Read and directly address the analyst's critical challenge and researcher evidence brief. Produce the concrete deliverable or implementation plan. Separate completed actions from proposals. Do not claim changes, deployments or tests unless actually performed. Include tests and rollback considerations."
  },
  {
    role: "supervisor",
    dependsOn: [1, 2, 3],
    instruction: "SUPERVISOR ADJUDICATION. Review the complete shared conversation. Evaluate the research, analyst challenge and worker response. Resolve disagreements only when evidence supports doing so; otherwise preserve uncertainty. Identify unsupported claims, omissions, security/cost risks and contradictions. Return the final recommendation, unresolved risks and explicit verification status. Do not mark unexecuted work as completed."
  }
]);

export function buildTeamDispatch(agents, objective) {
  if (typeof objective !== "string" || !objective.trim() || objective.trim().length > 5000) {
    return { valid: false, error: "TEAM_OBJECTIVE_INVALID" };
  }
  if (!Array.isArray(agents)) return { valid: false, error: "TEAM_AGENT_CATALOG_INVALID" };
  const active = agents.filter(agent => agent && agent.status === "active" && typeof agent.id === "string");
  const assignments = [];
  for (const phase of TEAM_SEQUENCE) {
    const agent = active.find(item => item.role === phase.role && !assignments.some(entry => entry.agentId === item.id));
    if (!agent) return { valid: false, error: "TEAM_ROLE_UNAVAILABLE", missingRole: phase.role };
    assignments.push({
      agentId: agent.id,
      role: phase.role,
      instruction: phase.instruction + "\n\nTEAM OBJECTIVE:\n" + objective.trim(),
      dependsOn: phase.dependsOn || []
    });
  }
  return { valid: true, steps: assignments };
}

export function verifyTeamDispatch(dispatch) {
  const failures = [];
  if (!dispatch?.valid || !Array.isArray(dispatch.steps) || dispatch.steps.length !== TEAM_SEQUENCE.length) failures.push("TEAM_PLAN_INCOMPLETE");
  const steps = dispatch?.steps || [];
  const expected = TEAM_SEQUENCE.map(item => item.role);
  if (steps.some((step, index) => step.role !== expected[index])) failures.push("TEAM_ROLE_ORDER_INVALID");
  if (new Set(steps.map(step => step.agentId)).size !== steps.length) failures.push("TEAM_AGENT_REUSED");
  for (let index = 0; index < steps.length; index++) {
    const deps = steps[index].dependsOn;
    if (!Array.isArray(deps) || deps.some(dep => !Number.isInteger(dep) || dep < 1 || dep > index)) failures.push("TEAM_DEPENDENCY_INVALID");
  }
  return { status: failures.length ? "rejected" : "passed", failures, phases: expected };
}
