/**
 * Check runs, commit statuses and commits
 * (https://docs.github.com/en/rest/checks, …/commits/statuses,
 * …/commits/commits). Only a GitHub App may create or update check runs.
 */
import type { JsonSchema } from "../../../json";
import type { HttpOperation } from "../../http-operations";
import {
  gitRef,
  integerId,
  jsonBody,
  page,
  perPage,
  repoParams,
  sha,
} from "./shared";

const checkRunId = integerId("The check run's ID.");

const timestamp = (description: string): JsonSchema => ({
  type: "string",
  format: "date-time",
  description: `${description} An ISO 8601 timestamp, e.g. \`2026-01-31T12:00:00Z\`.`,
});

const checkRunFields: Record<string, JsonSchema> = {
  name: {
    type: "string",
    minLength: 1,
    description: 'The check\'s name, shown on the pull request, e.g. "lint".',
  },
  details_url: {
    type: "string",
    format: "uri",
    description: "A page with the full details of the check.",
  },
  external_id: {
    type: "string",
    description: "Your own reference for this check run.",
  },
  status: {
    type: "string",
    enum: ["queued", "in_progress", "completed"],
    description:
      "The run's state. Setting `conclusion` sets it to `completed` automatically.",
  },
  started_at: timestamp("When the check began."),
  conclusion: {
    type: "string",
    enum: [
      "action_required",
      "cancelled",
      "failure",
      "neutral",
      "success",
      "skipped",
      "timed_out",
    ],
    description:
      "The outcome. Required with `status: completed` or `completed_at`; `action_required` also needs `details_url`.",
  },
  completed_at: timestamp("When the check finished."),
  output: {
    type: "object",
    description: "What the check reports on the pull request's Checks tab.",
    properties: {
      title: { type: "string", description: "The output's title." },
      summary: {
        type: "string",
        maxLength: 65535,
        description: "A Markdown summary of the result.",
      },
      text: {
        type: "string",
        maxLength: 65535,
        description: "Markdown details below the summary.",
      },
      annotations: {
        type: "array",
        maxItems: 50,
        description:
          "Up to 50 annotations on lines of changed files. Send more by updating the run again; they're appended.",
        items: {
          type: "object",
          properties: {
            path: {
              type: "string",
              description: "The file's path from the repo root.",
            },
            start_line: { type: "integer", minimum: 1 },
            end_line: { type: "integer", minimum: 1 },
            start_column: { type: "integer", minimum: 1 },
            end_column: { type: "integer", minimum: 1 },
            annotation_level: {
              type: "string",
              enum: ["notice", "warning", "failure"],
            },
            message: { type: "string", description: "What's wrong." },
            title: { type: "string" },
            raw_details: { type: "string" },
          },
          required: [
            "path",
            "start_line",
            "end_line",
            "annotation_level",
            "message",
          ],
          additionalProperties: false,
        },
      },
    },
    required: ["title", "summary"],
    additionalProperties: false,
  },
};

export const checkOperations: HttpOperation[] = [
  {
    name: "create_check_run",
    description:
      "Creates a check run on a commit, shown on its pull requests' Checks tab. Create it `in_progress` when work starts and finish it with update_check_run, or create it completed with a `conclusion` and `output` in one call. Docs: https://docs.github.com/en/rest/checks/runs#create-a-check-run",
    method: "POST",
    path: "/repos/{owner}/{repo}/check-runs",
    params: { path: repoParams },
    body: jsonBody(
      {
        ...checkRunFields,
        head_sha: { ...sha, description: "The commit to check." },
      },
      ["name", "head_sha"],
    ),
  },
  {
    name: "update_check_run",
    description:
      "Updates a check run: its status, conclusion, output or annotations. Setting `conclusion` completes it. Docs: https://docs.github.com/en/rest/checks/runs#update-a-check-run",
    method: "PATCH",
    path: "/repos/{owner}/{repo}/check-runs/{check_run_id}",
    params: { path: { ...repoParams, check_run_id: checkRunId } },
    body: jsonBody(checkRunFields),
  },
  {
    name: "get_check_run",
    description:
      "Gets one check run: its name, status, conclusion, output, commit and app. Docs: https://docs.github.com/en/rest/checks/runs#get-a-check-run",
    method: "GET",
    path: "/repos/{owner}/{repo}/check-runs/{check_run_id}",
    params: { path: { ...repoParams, check_run_id: checkRunId } },
  },
  {
    name: "list_check_runs_for_ref",
    description:
      "Lists the check runs on a commit, branch or tag, from every app, with each run's name, status and conclusion. Docs: https://docs.github.com/en/rest/checks/runs#list-check-runs-for-a-git-reference",
    method: "GET",
    path: "/repos/{owner}/{repo}/commits/{ref}/check-runs",
    params: {
      path: { ...repoParams, ref: gitRef },
      query: {
        check_name: {
          type: "string",
          description: "Only check runs with this name.",
        },
        status: {
          type: "string",
          enum: ["queued", "in_progress", "completed"],
          description: "Only check runs in this state.",
        },
        filter: {
          type: "string",
          enum: ["latest", "all"],
          description:
            "`latest` (default) returns each check's most recent run; `all` returns every run.",
        },
        app_id: {
          type: "integer",
          description: "Only check runs created by this GitHub App.",
        },
        per_page: perPage,
        page,
      },
    },
  },
  {
    name: "create_commit_status",
    description:
      "Sets a commit status (the older, simpler alternative to a check run): a state, a short description and a link, under a `context` name. A new status for the same context replaces the old one. Docs: https://docs.github.com/en/rest/commits/statuses#create-a-commit-status",
    method: "POST",
    path: "/repos/{owner}/{repo}/statuses/{sha}",
    params: { path: { ...repoParams, sha } },
    body: jsonBody(
      {
        state: {
          type: "string",
          enum: ["error", "failure", "pending", "success"],
          description: "The status's state.",
        },
        target_url: {
          type: "string",
          format: "uri",
          description: "A page with details, linked from the status.",
        },
        description: {
          type: "string",
          maxLength: 140,
          description: "A short description of the status.",
        },
        context: {
          type: "string",
          description:
            'A label telling this status apart from others on the commit (default "default"), e.g. "ci/build".',
        },
      },
      ["state"],
    ),
  },
  {
    name: "get_combined_status_for_ref",
    description:
      "Gets a commit's, branch's or tag's combined commit status (`success`, `pending` or `failure`) and the latest status for each context. Check runs aren't included; use list_check_runs_for_ref. Docs: https://docs.github.com/en/rest/commits/statuses#get-the-combined-status-for-a-specific-reference",
    method: "GET",
    path: "/repos/{owner}/{repo}/commits/{ref}/status",
    params: {
      path: { ...repoParams, ref: gitRef },
      query: { per_page: perPage, page },
    },
  },
  {
    name: "get_commit",
    description:
      "Gets one commit: its message, author, parents, stats and changed files with their patches (up to 300 files per page). Docs: https://docs.github.com/en/rest/commits/commits#get-a-commit",
    method: "GET",
    path: "/repos/{owner}/{repo}/commits/{ref}",
    params: {
      path: { ...repoParams, ref: gitRef },
      query: { per_page: perPage, page },
    },
  },
  {
    name: "compare_commits",
    description:
      "Compares two commits, branches or tags: how far ahead and behind head is, the commits between them and the changed files with patches. Docs: https://docs.github.com/en/rest/commits/commits#compare-two-commits",
    method: "GET",
    path: "/repos/{owner}/{repo}/compare/{basehead}",
    params: {
      path: {
        ...repoParams,
        basehead: {
          type: "string",
          minLength: 1,
          description:
            "`BASE...HEAD`: two refs or SHAs joined by three dots, e.g. `main...my-branch`. Prefix a ref with `owner:` to compare across forks.",
        },
      },
      query: { per_page: perPage, page },
    },
  },
];
