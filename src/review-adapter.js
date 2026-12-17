/**
 * Fail-closed adapter for a separate model-based quality reviewer.
 * Storage failures propagate; malformed model verdicts fail closed.
 */
export function createJsonReviewAdapter({
  execute,
  criteria = "Check factual support, task completion, internal consistency, and whether claims exceed the supplied evidence.",
  store = null,
  workerName = "checker",
  model = null
} = {}) {
  if (typeof execute !== "function") throw new TypeError("review execute adapter is required");
  return async function review({ task, result, taskId, worker, role, signal }) {
    if (store) {
      await store.ensureWorker({ worker: workerName, role: "Independent quality review", provider: "groq", model });
      await store.saveTask(workerName, taskId, { status: "reviewing", subjectWorker: worker, task: structuredClone(task) });
    }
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
      }, { taskId, worker: workerName, role: "Independent quality review", signal });
    } catch (error) {
      if (!signal?.aborted) {
        await store?.saveTask?.(workerName, taskId, { status: "failed", error: { message: String(error?.message ?? error).slice(0, 500) } });
        await store?.appendMemory?.(workerName, { type: "review.failed", taskId, message: String(error?.message ?? error).slice(0, 500) });
      }
      throw error;
    }

    const raw = response?.content;
    let verdict;
    if (typeof raw !== "string") {
      verdict = { approved: false, notes: "Reviewer returned no text verdict" };
    } else {
      try {
        const parsed = JSON.parse(raw.trim());
        verdict = typeof parsed.approved === "boolean"
          ? { approved: parsed.approved, notes: typeof parsed.notes === "string" ? parsed.notes.slice(0, 2000) : "" }
          : { approved: false, notes: "Reviewer JSON omitted boolean approved field" };
      } catch {
        verdict = { approved: false, notes: "Reviewer output was not valid JSON" };
      }
    }

    if (store) {
      await store.saveTask(workerName, taskId, { status: verdict.approved ? "approved" : "rejected", review: verdict });
      await store.appendMemory(workerName, { type: "review.completed", taskId, approved: verdict.approved, notes: verdict.notes });
    }
    return verdict;
  };
}
