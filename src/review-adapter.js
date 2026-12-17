/**
 * Fail-closed adapter for a separate model-based quality reviewer.
 * The reviewer model must return a strict JSON verdict; malformed output is rejected.
 */
export function createJsonReviewAdapter({ execute, criteria = "Check factual support, task completion, internal consistency, and whether claims exceed the supplied evidence." } = {}) {
  if (typeof execute !== "function") throw new TypeError("review execute adapter is required");
  return async function review({ task, result, taskId, worker, role }) {
    const response = await execute({
      prompt: [
        "You are an independent quality reviewer. Do not rewrite the work.",
        criteria,
        "Return ONLY one JSON object: {\"approved\": boolean, \"notes\": string}.",
        "Approve only if the result satisfies the task and is supported by the supplied evidence.",
        JSON.stringify({ taskId, worker, role, task, result })
      ].join("\n\n")
    }, { taskId, worker: "quality-reviewer", role: "Independent quality review" });
    const raw = response?.content;
    if (typeof raw !== "string") return { approved: false, notes: "Reviewer returned no text verdict" };
    try {
      const parsed = JSON.parse(raw.trim());
      if (typeof parsed.approved !== "boolean") return { approved: false, notes: "Reviewer JSON omitted boolean approved field" };
      return {
        approved: parsed.approved,
        notes: typeof parsed.notes === "string" ? parsed.notes.slice(0, 2000) : ""
      };
    } catch {
      return { approved: false, notes: "Reviewer output was not valid JSON" };
    }
  };
}
