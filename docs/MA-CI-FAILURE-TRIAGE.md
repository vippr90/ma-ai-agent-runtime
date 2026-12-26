# MA CI Failure Triage

The MA CI Failure Triage workflow listens for completed runs of the repository's CI workflow. When a run fails, it creates one deduplicated GitHub issue containing failed job/step names, branch, commit and workflow URL.

## Security properties

- Runs trusted code from the default branch; it never checks out the failed pull request's head commit.
- Uses the repository-scoped GITHUB_TOKEN with only actions: read, contents: read and issues: write.
- Does not download or copy raw logs, artifacts, request bodies, prompts, provider output or secrets into issues.
- Deduplicates by workflow run ID.
- Does not modify code, merge pull requests, or deploy a fix.

The issue becomes a durable work item for the MA repair workflow: reproduce in isolation, create a minimal patch, add regression coverage, run CI and Worker dry-run, then independently verify the result.
