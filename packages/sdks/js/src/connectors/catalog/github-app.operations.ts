/**
 * GitHub's REST API, as the project's GitHub App installation, written by
 * hand from its docs (https://docs.github.com/en/rest). The relay serves
 * these operations as MCP (ADR 0040) and signs each call with an
 * installation token narrowed to the call's repo and to the one permission
 * `githubAppOperationPermissions` names for the operation (ADR 0043).
 *
 * Every path starts with `/repos/{owner}/{repo}/`, so every call names the
 * repo its token is narrowed to. No operation needs `contents: write`:
 * pushing stays with the git credential route.
 */
import type { HttpOperation } from "../http-operations";
import { actionOperations } from "./github-app-operations/actions";
import { checkOperations } from "./github-app-operations/checks";
import { issueOperations } from "./github-app-operations/issues";
import { pullOperations } from "./github-app-operations/pulls";
import type { GitHubAppOperationPermission } from "./github-app-operations/shared";

export type {
  GitHubAppOperationPermission,
  GitHubAppPermissionLevel,
  GitHubAppPermissionName,
} from "./github-app-operations/shared";

export const operations: readonly HttpOperation[] = [
  ...checkOperations,
  ...pullOperations,
  ...issueOperations,
  ...actionOperations,
];

/** The App permission each `github-app` operation needs, by operation name. */
export const githubAppOperationPermissions = Object.freeze({
  create_check_run: { checks: "write" },
  update_check_run: { checks: "write" },
  get_check_run: { checks: "read" },
  list_check_runs_for_ref: { checks: "read" },
  create_commit_status: { statuses: "write" },
  get_combined_status_for_ref: { statuses: "read" },
  get_commit: { contents: "read" },
  compare_commits: { contents: "read" },
  get_pull_request: { pull_requests: "read" },
  list_pull_request_files: { pull_requests: "read" },
  list_pull_request_commits: { pull_requests: "read" },
  update_pull_request: { pull_requests: "write" },
  create_pull_request_review: { pull_requests: "write" },
  create_review_comment: { pull_requests: "write" },
  request_reviewers: { pull_requests: "write" },
  get_issue: { issues: "read" },
  create_issue: { issues: "write" },
  update_issue: { issues: "write" },
  list_issue_comments: { issues: "read" },
  create_issue_comment: { issues: "write" },
  update_issue_comment: { issues: "write" },
  add_labels: { issues: "write" },
  remove_label: { issues: "write" },
  add_assignees: { issues: "write" },
  list_workflow_runs: { actions: "read" },
  get_workflow_run: { actions: "read" },
  rerun_failed_jobs: { actions: "write" },
} as const satisfies Readonly<Record<string, GitHubAppOperationPermission>>);

export type GitHubAppOperationName = keyof typeof githubAppOperationPermissions;

/** The App permission `name` needs, or `undefined` when it isn't a `github-app` operation. */
export function githubAppOperationPermission(
  name: string,
): GitHubAppOperationPermission | undefined {
  return Object.hasOwn(githubAppOperationPermissions, name)
    ? githubAppOperationPermissions[name as GitHubAppOperationName]
    : undefined;
}
