/**
 * Fail-closed adapter for a separate model-based quality reviewer.
 * The reviewer model must return a strict JSON verdict; malformed output is rejected.
 */
export function createJsonReviewAdapter({ execute, criteria = "Check factual support, task completion, internal consistency, and whether claims exceed the supplied evidence.", store = null, workerName = "checker", model = null } = {}) {
  if (typeof execute !== "function") throw new TypeError("review execute adapter is required");
  if (store) store.ensureWorker({ worker: workerName, role: "Independent quality review", provider: "groq", model });
  return async function review({ task, result, taskId, worker, role }) {
    await store?.saveTask?.(workerName, taskId, { status: "reviewing", subjectWorker: worker, task: structuredClone(task) });
    let response;
    try {
      response = await execute({
      prompt: [
        "You are an independent quality reviewer. Do not rewrite the work.",
        criteria,
        "Return ONLY one JSON object: {\"approved\": boolean, \"notes\": string}.",
        "Approve only if the result satisfies the task and is supported by the supplied evidence.",
        JSON.stringify({ taskId, worker, role, task, result })
      ].join("\n\n")
      }, { taskId, worker: workerName, role: "Independent quality review" });
    } catch (error) {
      await store?.saveTask?.(workerName, taskId, { status: "failed", error: { message: String(error?.message ?? error).slice(0, 500) } });
      await store?.appendMemory?.(workerName, { type: "review.failed", taskId, message: String(error?.message ?? error).slice(0, 500) });
      throw error;
    }
    const raw = response?.content;
    if (typeof raw !== "string") {
      const verdict = { approved: false, notes: "Reviewer returned no text verdict" };
      store?.saveTask?.(workerName, taskId, { status: "rejected", review: verdict });
      await store?.appendMemory?.(workerName, { type: "review.completed", taskId, approved: false });
      return verdict;
    }
    try {
      const parsed = JSON.parse(raw.trim());
      if (typeof parsed.approved !== "boolean") {
        const verdict = { approved: false, notes: "Reviewer JSON omitted boolean approved field" };
        await store?.saveTask?.(workerName, taskId, { status: "rejected", review: verdict });
        await store?.appendMemory?.(workerName, { type: "review.completed", taskId, approved: false, notes: verdict.notes });
        return verdict;
      }
      const verdict = {
        approved: parsed.approved,
        notes: typeof parsed.notes === "string" ? parsed.notes.slice(0, 2000) : ""
      };
      store?.saveTask?.(workerName, taskId, { status: verdict.approved ? "approved" : "rejected", review: verdict });
      store?.appendMemory?.(workerName, { type: "review.completed", taskId, approved: verdict.approved, notes: verdict.notes });
      return verdict;
    } catch {
      const verdict = { approved: false, notes: "Reviewer output was not valid JSON" };
      store?.saveTask?.(workerName, taskId, { status: "rejected", review: verdict });
      store?.appendMemory?.(workerName, { type: "review.completed", taskId, approved: false, notes: verdict.notes });
      return verdict;
    }
  };
}
