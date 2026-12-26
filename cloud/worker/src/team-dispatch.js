const TEAM_SEQUENCE = Object.freeze([
  {
    role: "researcher",
    instruction: "RESEARCH PHASE / EVIDENCE BRIEF. Investigate the objective using available context and evidence. Separate verified facts, assumptions, unknowns and source-quality limits. Return concise findings and concrete evidence. Anticipate reasonable objections and identify evidence that could disprove your findings. Do not invent browsing, tests or actions."
  },
  {
    role: "analyst",
    dependsOn: [1],
    instruction: "ADAPTIVE CHALLENGE GATE / ANALYST. Read the researcher evidence brief. Identify material gaps, contradictions, alternatives and dependencies. Decide whether another research exchange is genuinely necessary before execution. If a material question could change the recommendation or create a significant safety, correctness or cost risk, ask up to three precise questions and end with the exact line MA_DEBATE_DECISION: CONTINUE. Otherwise end with the exact line MA_DEBATE_DECISION: PROCEED. Do not request another round for minor or merely stylistic uncertainty. Do not omit the decision line."
  },
  {
    role: "researcher",
    dependsOn: [1, 2],
    instruction: "OPTIONAL RESEARCH CLARIFICATION. This step runs only when the adaptive debate gate explicitly requests it. Answer each material analyst question directly. For every answer, label it verified, inferred, unknown or not verifiable; cite evidence available in context, correct earlier errors openly, and do not fabricate sources. If evidence is insufficient, say so."
  },
  {
    role: "analyst",
    dependsOn: [1, 2, 3],
    instruction: "OPTIONAL FINAL ANALYST REVIEW. Review the researcher clarification. Test whether the answers actually resolve the challenge. Identify remaining contradictions, unsupported leaps and residual risks. State which objections are resolved, partly resolved or unresolved, with reasons. Do not manufacture disagreement."
  },
  {
    role: "worker",
    dependsOn: [1, 2, 3, 4],
    instruction: "EXECUTION / DELIVERABLE. Read the entire shared conversation, including any optional clarification exchange if one ran. Produce the concrete deliverable or implementation plan. Address unresolved objections explicitly, distinguish completed actions from proposals, and include tests, safety boundaries and rollback considerations. Do not claim actions that were not performed."
  },
  {
    role: "supervisor",
    dependsOn: [1, 2, 3, 4, 5],
    instruction: "SUPERVISOR ADJUDICATION. Review the complete evidence brief, adaptive gate decision, any researcher clarification and analyst review, and worker deliverable. Resolve disagreements only when evidence supports doing so; otherwise preserve uncertainty. Identify unsupported claims, omissions, security/cost risks and contradictions. Return the final recommendation, unresolved risks and explicit verification status. Do not mark unexecuted work as completed."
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


// Fail closed: only an explicit analyst decision can spend quota on the optional exchange.
export function shouldContinueDebate(output) {
  if (typeof output !== "string" || !output || output.length > 12000) return false;
  return /MA_DEBATE_DECISION\s*:\s*CONTINUE\b/i.test(output);
}
