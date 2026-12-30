/** GitHub Actions workflow runs (https://docs.github.com/en/rest/actions/workflow-runs). */
import type { HttpOperation } from "../../http-operations";
import { integerId, page, perPage, repoParams, sha } from "./shared";

const runParams = { ...repoParams, run_id: integerId("The workflow run's ID.") };

export const actionOperations: HttpOperation[] = [
  {
    name: "list_workflow_runs",
    description:
      "Lists the repository's GitHub Actions workflow runs, newest first, with each run's ID, workflow name, branch, head SHA, event, status and conclusion. Filter by branch, event, status or commit. Docs: https://docs.github.com/en/rest/actions/workflow-runs#list-workflow-runs-for-a-repository",
    method: "GET",
    path: "/repos/{owner}/{repo}/actions/runs",
    params: {
      path: repoParams,
      query: {
        branch: {
          type: "string",
          description: "Only runs for pushes to, or pull requests from, this branch.",
        },
        event: {
          type: "string",
          description:
            'Only runs started by this event, e.g. "push" or "pull_request".',
        },
        actor: {
          type: "string",
          description: "Only runs started by this user's login.",
        },
        status: {
          type: "string",
          enum: [
            "completed",
            "action_required",
            "cancelled",
            "failure",
            "neutral",
            "skipped",
            "stale",
            "success",
            "timed_out",
            "in_progress",
            "queued",
            "requested",
            "waiting",
            "pending",
          ],
          description: "Only runs with this status or conclusion.",
        },
        head_sha: { ...sha, description: "Only runs for this commit." },
        per_page: perPage,
        page,
      },
    },
  },
  {
    name: "get_workflow_run",
    description:
      "Gets one workflow run: its workflow, branch, head SHA, event, status, conclusion, attempt number and links to its jobs and logs. Docs: https://docs.github.com/en/rest/actions/workflow-runs#get-a-workflow-run",
    method: "GET",
    path: "/repos/{owner}/{repo}/actions/runs/{run_id}",
    params: { path: runParams },
  },
  {
    name: "rerun_failed_jobs",
    description:
      "Re-runs the failed jobs of a completed workflow run, and the jobs that depend on them, as a new attempt of the same run. Docs: https://docs.github.com/en/rest/actions/workflow-runs#re-run-failed-jobs-from-a-workflow-run",
    method: "POST",
    path: "/repos/{owner}/{repo}/actions/runs/{run_id}/rerun-failed-jobs",
    params: { path: runParams },
    body: {
      contentType: "application/json",
      required: false,
      schema: {
        type: "object",
        properties: {
          enable_debug_logging: {
            type: "boolean",
            description: "Whether to turn on debug logging for the re-run.",
          },
        },
        additionalProperties: false,
      },
    },
  },
];
