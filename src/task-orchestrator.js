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

export function validateTaskConfig(config, availableProviderIds) {
  if (!config || typeof config !== "object" || Array.isArray(config) ||
      Object.keys(config).some(key => !["providers", "minResponses"].includes(key))) {
    return { valid: false, error: "TASK_CONFIG_INVALID" };
  }
  if (!Array.isArray(availableProviderIds) || availableProviderIds.length > 7 ||
      availableProviderIds.some(id => typeof id !== "string" || !id.trim())) {
    return { valid: false, error: "TASK_PROVIDER_CATALOG_INVALID" };
  }
  const available = [...new Set(availableProviderIds)];
  const requested = config.providers === undefined ? available : config.providers;
  if (!Array.isArray(requested) || requested.length < 1 || requested.length > 7 ||
      requested.some(id => typeof id !== "string" || !id.trim()) ||
      new Set(requested).size !== requested.length ||
      requested.some(id => !available.includes(id))) {
    return { valid: false, error: "TASK_PROVIDERS_INVALID" };
  }
  const minResponses = config.minResponses === undefined ? 1 : config.minResponses;
  if (!Number.isInteger(minResponses) || minResponses < 1 || minResponses > requested.length) {
    return { valid: false, error: "TASK_MIN_RESPONSES_INVALID" };
  }
  return { valid: true, config: { providers: [...requested], minResponses } };
}
