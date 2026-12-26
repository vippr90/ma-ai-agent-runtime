const TEAM_SEQUENCE = Object.freeze([
  {
    role: "researcher",
    instruction: "RESEARCH PHASE / EVIDENCE BRIEF. Investigate the objective using available context and evidence. Separate verified facts, assumptions, unknowns and source-quality limits. Return concise findings and concrete evidence. Anticipate reasonable objections and identify evidence that could disprove your findings. Do not invent browsing, tests or actions."
  },
  {
    role: "analyst",
    dependsOn: [1],
    instruction: "CHALLENGE ROUND 1 / ANALYST QUESTIONS. Read the researcher evidence brief. Identify gaps, contradictions, alternatives and dependencies. Ask the researcher up to three precise clarification questions, prioritize the most consequential unsupported assumptions, and state what evidence would change your view. Do not merely repeat the brief."
  },
  {
    role: "researcher",
    dependsOn: [1, 2],
    instruction: "CHALLENGE ROUND 1 / RESEARCHER REPLY. Read the analyst's challenge and answer each material question directly. For every answer, label it verified, inferred, unknown or not verifiable; cite the evidence available in context, correct earlier errors openly, and do not fabricate sources. If evidence is insufficient, say so."
  },
  {
    role: "analyst",
    dependsOn: [1, 2, 3],
    instruction: "CHALLENGE ROUND 2 / ANALYST REBUTTAL. Review the researcher clarification. Test whether the answers actually resolve the challenge. Identify remaining contradictions, unsupported leaps and residual risks. State which objections are resolved, partly resolved or unresolved, with reasons. Do not manufacture disagreement."
  },
  {
    role: "worker",
    dependsOn: [1, 2, 3, 4],
    instruction: "EXECUTION / DELIVERABLE. Read the entire shared conversation, including both challenge rounds. Produce the concrete deliverable or implementation plan. Address unresolved objections explicitly, distinguish completed actions from proposals, and include tests, safety boundaries and rollback considerations. Do not claim actions that were not performed."
  },
  {
    role: "supervisor",
    dependsOn: [1, 2, 3, 4, 5],
    instruction: "SUPERVISOR ADJUDICATION. Review the complete evidence brief, questions, researcher replies, analyst rebuttal and worker deliverable. Resolve disagreements only when evidence supports doing so; otherwise preserve uncertainty. Identify unsupported claims, omissions, security/cost risks and contradictions. Return the final recommendation, unresolved risks and explicit verification status. Do not mark unexecuted work as completed."
  }
]);

export function buildTeamDispatch(agents, objective) {
  if (typeof objective !== "string" || !objective.trim() || objective.trim().length > 5000) {
    return { valid: false, error: "TEAM_OBJECTIVE_INVALID" };
  }
  if (!Array.isArray(agents)) return { valid: false, error: "TEAM_AGENT_CATALOG_INVALID" };
  const active = agents.filter(agent => agent && agent.status === "active" && typeof agent.id === "string");
  const roleAgents = new Map();
  for (const role of ["researcher", "analyst", "worker", "supervisor"]) {
    const agent = active.find(item => item.role === role);
    if (!agent) return { valid: false, error: "TEAM_ROLE_UNAVAILABLE", missingRole: role };
    roleAgents.set(role, agent);
  }
  const assignments = TEAM_SEQUENCE.map(phase => {
    const agent = roleAgents.get(phase.role);
    return {
      agentId: agent.id,
      role: phase.role,
      instruction: phase.instruction + "\n\nTEAM OBJECTIVE:\n" + objective.trim(),
      dependsOn: phase.dependsOn || []
    };
  });
  return { valid: true, steps: assignments };
}

export function verifyTeamDispatch(dispatch) {
  const failures = [];
  if (!dispatch?.valid || !Array.isArray(dispatch.steps) || dispatch.steps.length !== TEAM_SEQUENCE.length) failures.push("TEAM_PLAN_INCOMPLETE");
  const steps = dispatch?.steps || [];
  const expected = TEAM_SEQUENCE.map(item => item.role);
  if (steps.some((step, index) => step.role !== expected[index])) failures.push("TEAM_ROLE_ORDER_INVALID");
  const roleAssignments = new Map();
  for (const step of steps) {
    if (roleAssignments.has(step.role) && roleAssignments.get(step.role) !== step.agentId) failures.push("TEAM_ROLE_AGENT_MISMATCH");
    roleAssignments.set(step.role, step.agentId);
  }
  if (new Set(roleAssignments.values()).size !== 4 || roleAssignments.size !== 4) failures.push("TEAM_SPECIALISTS_NOT_DISTINCT");
  for (let index = 0; index < steps.length; index++) {
    const deps = steps[index].dependsOn;
    if (!Array.isArray(deps) || deps.some(dep => !Number.isInteger(dep) || dep < 1 || dep > index) || new Set(deps).size !== deps.length) failures.push("TEAM_DEPENDENCY_INVALID");
  }
  return { status: failures.length ? "rejected" : "passed", failures, phases: expected, rounds: 2, maxSteps: 6 };
}
