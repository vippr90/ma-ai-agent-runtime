import test from "node:test";
import assert from "node:assert/strict";
import { triageFailedRun } from "./triage-failed-run.mjs";

function response(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, async json() { return body; } };
}

const run = {
  id: 12345, run_number: 77, name: "CI", conclusion: "failure",
  head_branch: "feat/example", head_sha: "abcdef1234567890",
  html_url: "https://github.com/acme/project/actions/runs/12345"
};

test("successful runs are ignored without GitHub API calls", async () => {
  let calls = 0;
  const result = await triageFailedRun({ owner: "acme", repo: "project", run: { ...run, conclusion: "success" }, token: "x", fetchImpl: async () => { calls++; } });
  assert.equal(result.status, "skipped");
  assert.equal(calls, 0);
});

test("failed run creates a metadata-only issue and never requests logs", async () => {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, options });
    if (url.includes("/jobs?")) return response({ jobs: [{ name: "test (22)", conclusion: "failure", steps: [{ name: "node --test", conclusion: "failure" }] }] });
    if (url.endsWith("/issues?state=all&per_page=100")) return response([]);
    if (url.endsWith("/issues")) return response({ number: 88, html_url: "https://github.com/acme/project/issues/88" }, 201);
    throw new Error("Unexpected endpoint");
  };
  const result = await triageFailedRun({ owner: "acme", repo: "project", run, token: "test-token", fetchImpl });
  assert.equal(result.status, "created");
  assert.equal(result.issueNumber, 88);
  assert.equal(calls.length, 3);
  assert.ok(calls.every(call => !call.url.includes("/logs")));
  const payload = JSON.parse(calls[2].options.body);
  assert.match(payload.body, /metadata only/);
  assert.match(payload.body, /test \(22\)/);
  assert.doesNotMatch(payload.body, /ghp_[A-Za-z0-9]+|private prompt|stack trace content/i);
});

test("duplicate failed runs do not create another issue", async () => {
  let createCalls = 0;
  const fetchImpl = async url => {
    if (url.includes("/jobs?")) return response({ jobs: [{ name: "test", conclusion: "failure" }] });
    if (url.includes("/issues?")) return response([{ number: 12, body: "<!-- ma-ci-failure-run:12345 -->" }]);
    createCalls++;
    return response({}, 201);
  };
  const result = await triageFailedRun({ owner: "acme", repo: "project", run, token: "x", fetchImpl });
  assert.equal(result.status, "duplicate");
  assert.equal(result.issueNumber, 12);
  assert.equal(createCalls, 0);
});

test("missing credentials fail closed", async () => {
  await assert.rejects(() => triageFailedRun({ owner: "acme", repo: "project", run, token: "" }), /TRIAGE_INPUT_INVALID/);
});
