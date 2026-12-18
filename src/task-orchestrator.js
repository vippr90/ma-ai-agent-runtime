export function validateTaskPlan(steps) {
  if (!Array.isArray(steps) || steps.length < 1 || steps.length > 5) {
    return { valid: false, error: "Orchestrated tasks require 1–5 steps" };
  }
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (!step || typeof step.agentId !== "string" || !step.agentId.trim() || typeof step.instruction !== "string" ||
        !step.instruction.trim() || step.instruction.length > 4000) {
      return { valid: false, error: "Each step requires an agentId and 1–4000 character instruction" };
    }
    const deps = Array.isArray(step.dependsOn) ? step.dependsOn : [];
    if (deps.some(dep => !Number.isInteger(dep) || dep < 1 || dep >= i + 1) ||
        new Set(deps).size !== deps.length) {
      return { valid: false, error: "Dependencies must reference unique earlier step numbers" };
    }
  }
  return { valid: true };
}
