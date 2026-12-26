import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const API = "https://api.github.com";

async function githubJson(fetchImpl, url, token, options = {}) {
  const response = await fetchImpl(url, {
    ...options,
    headers: {
      accept: "application/vnd.github+json",
      authorization: "Bearer " + token,
      "x-github-api-version": "2022-11-28",
      ...(options.headers || {})
    }
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error("GITHUB_API_" + response.status);
  return body;
}

function safeText(value, max = 120) {
  return String(value || "unknown").replace(/[\r\n\t]/g, " ").replace(/[*_<>]/g, "").slice(0, max);
}

/** Create one metadata-only issue for each failed CI run; never copy raw logs. */
export async function triageFailedRun({ owner, repo, run, token, fetchImpl = fetch }) {
  if (!owner || !repo || !run?.id || !token) throw new Error("TRIAGE_INPUT_INVALID");
  if (run.conclusion !== "failure") return { status: "skipped", reason: "RUN_NOT_FAILED" };

  const base = API + "/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo);
  const jobsPayload = await githubJson(fetchImpl, base + "/actions/runs/" + run.id + "/jobs?per_page=100", token);
  const failedJobs = (jobsPayload.jobs || []).filter(job => job.conclusion === "failure");
  if (!failedJobs.length) return { status: "skipped", reason: "NO_FAILED_JOBS" };

  const marker = "<!-- ma-ci-failure-run:" + run.id + " -->";
  const existing = await githubJson(fetchImpl, base + "/issues?state=all&per_page=100", token);
  const duplicate = (existing || []).find(issue => !issue.pull_request && String(issue.body || "").includes(marker));
  if (duplicate) return { status: "duplicate", issueNumber: duplicate.number };

  const branch = safeText(run.head_branch, 80);
  const title = "[MA CI Failure] Run #" + Number(run.run_number || run.id) + " - " + branch;
  const jobLines = failedJobs.map(job => {
    const failedSteps = (job.steps || []).filter(step => step.conclusion === "failure").map(step => safeText(step.name, 100));
    return "- **" + safeText(job.name, 100) + "**" + (failedSteps.length ? ": " + failedSteps.join(", ") : "");
  });
  const body = [
    marker,
    "## Automated CI failure report",
    "",
    "A GitHub Actions CI run failed. This issue contains workflow metadata only; raw logs, artifacts, request data and secrets are not copied.",
    "",
    "- Workflow: " + safeText(run.name, 100),
    "- Run: #" + Number(run.run_number || run.id),
    "- Branch: " + branch,
    "- Commit: " + safeText(run.head_sha, 64),
    "- Workflow URL: " + String(run.html_url || "").replace(/[\r\n)]/g, ""),
    "",
    "### Failed jobs",
    ...jobLines,
    "",
    "### Required handling",
    "1. Reproduce the failure in an isolated branch or CI run.",
    "2. Inspect the relevant logs in GitHub Actions, taking care not to copy secrets or personal data.",
    "3. Propose a minimal patch and add a regression test.",
    "4. Run the full test suite and Worker dry-run.",
    "5. Independently verify the proposed fix before merge.",
    "",
    "Created by MA Self-Healing Intelligence. No code was modified or deployed by this workflow."
  ].join("\n");

  const issue = await githubJson(fetchImpl, base + "/issues", token, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title, body })
  });
  return { status: "created", issueNumber: issue.number, url: issue.html_url, failedJobs: failedJobs.length };
}

async function main() {
  const event = JSON.parse(await readFile(process.env.GITHUB_EVENT_PATH, "utf8"));
  const [owner, repo] = String(process.env.GITHUB_REPOSITORY || "").split("/");
  const result = await triageFailedRun({
    owner, repo, run: event.workflow_run, token: process.env.GITHUB_TOKEN
  });
  process.stdout.write(JSON.stringify(result) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    process.stderr.write(String(error?.message || "TRIAGE_FAILED") + "\n");
    process.exitCode = 1;
  });
}
