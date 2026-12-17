const BLOCKED = "blocked";
const HELD = "held";
const ELIGIBLE = "eligible";

const uniqueStrings = (value) =>
  Array.isArray(value)
    ? [...new Set(value.filter((item) => typeof item === "string" && item.trim()).map((item) => item.trim()))]
    : [];

export function evaluateCapability(candidate, context = {}) {
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
    throw new TypeError("candidate must be an object");
  }
  if (typeof candidate.id !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{1,127}$/.test(candidate.id)) {
    throw new TypeError("candidate.id must be a stable 2-128 character identifier");
  }
  if (typeof candidate.name !== "string" || !candidate.name.trim()) {
    throw new TypeError("candidate.name is required");
  }

  const blocked = [];
  const held = [];
  const license = typeof candidate.license === "string" ? candidate.license.trim() : "";
  const costModel = candidate.cost_model;
  const maxMonthlyCost = Number.isFinite(context.maxMonthlyCostUsd) ? context.maxMonthlyCostUsd : 0;
  const cloudOnly = context.cloudOnly !== false;
  const availableServices = new Set(uniqueStrings(context.connectedServices));
  const availablePermissions = new Set(uniqueStrings(context.availablePermissions));

  if (!license || ["NOASSERTION", "UNKNOWN", "UNLICENSED"].includes(license.toUpperCase()) ||
      candidate.license_verified !== true) {
    held.push("license_not_verified");
  }
  if (!["free", "free_tier", "paid", "unknown"].includes(costModel)) {
    held.push("cost_model_not_verified");
  } else if (costModel === "paid") {
    blocked.push("paid_service_required");
  } else if (costModel === "unknown") {
    held.push("cost_not_verified");
  }

  if (candidate.monthly_cost_usd === undefined || candidate.monthly_cost_usd === null) {
    held.push("monthly_cost_not_verified");
  } else {
    const monthlyCost = Number(candidate.monthly_cost_usd);
    if (!Number.isFinite(monthlyCost) || monthlyCost < 0) {
      held.push("monthly_cost_not_verified");
    } else if (monthlyCost > maxMonthlyCost) {
      blocked.push("cost_exceeds_zero_cost_policy");
    }
  }

  if (candidate.requires_payment_card === true) blocked.push("payment_card_required");
  else if (candidate.requires_payment_card !== false) held.push("payment_card_requirement_not_verified");

  if (candidate.automatic_paid_overage === true) blocked.push("automatic_paid_overage");
  else if (candidate.automatic_paid_overage !== false) held.push("overage_policy_not_verified");

  if (candidate.requires_pc === true || candidate.requires_local_pc === true) blocked.push("pc_dependency");
  else if (candidate.requires_pc !== false && candidate.requires_local_pc !== false) held.push("pc_dependency_not_verified");

  if (candidate.requires_self_hosted_runner === true) blocked.push("self_hosted_runner_required");
  else if (candidate.requires_self_hosted_runner !== false) held.push("runner_requirement_not_verified");
  if (candidate.cloud_compatible === false) blocked.push("not_cloud_compatible");
  else if (cloudOnly && candidate.cloud_compatible !== true) held.push("cloud_compatibility_not_verified");

  if (costModel === "free_tier" && candidate.overages_disabled !== true) {
    held.push("free_tier_overage_guardrail_not_verified");
  }

  if (candidate.evidence_verified !== true ||
      typeof candidate.source_url !== "string" ||
      !candidate.source_url.startsWith("https://")) {
    held.push("official_evidence_not_verified");
  }

  for (const service of uniqueStrings(candidate.required_services)) {
    if (!availableServices.has(service)) held.push("service_not_connected:" + service);
  }
  for (const permission of uniqueStrings(candidate.required_permissions)) {
    if (!availablePermissions.has(permission)) held.push("permission_unavailable:" + permission);
  }
  if (candidate.requires_account === true && candidate.account_ready !== true) {
    held.push("account_not_connected");
  } else if (candidate.requires_account !== true && candidate.requires_account !== false) {
    held.push("account_requirement_not_verified");
  }

  const reasons = [...new Set([...blocked, ...held])];
  const decision = blocked.length ? BLOCKED : held.length ? HELD : ELIGIBLE;
  return {
    id: candidate.id,
    name: candidate.name.trim().slice(0, 200),
    decision,
    queue: decision === ELIGIBLE,
    reasons,
  };
}

export function partitionCapabilities(candidates, context = {}) {
  if (!Array.isArray(candidates)) throw new TypeError("candidates must be an array");
  const decisions = candidates.map((candidate) => evaluateCapability(candidate, context));
  return {
    queue: decisions.filter((item) => item.decision === ELIGIBLE),
    held: decisions.filter((item) => item.decision === HELD),
    dropped: decisions.filter((item) => item.decision === BLOCKED),
    decisions,
  };
}
