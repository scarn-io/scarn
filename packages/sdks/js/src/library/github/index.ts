/**
 * `@scarn/sdk/library/github`: GitHub integration rules and issue imports.
 */
export {
  githubIssueImport,
  type GitHubIssueImportOptions,
  type GitHubIssueImportScheduleOptions,
  type GitHubIssueImportStep,
} from "./github-issue-import";
export type { GitHubAuth } from "./auth";
export { onWorkflowFailed, type OnWorkflowFailedOptions } from "./event-rules";
export {
  mapGitHubIssue,
  type GitHubIssue,
  type GitHubWorkItem,
  type MapGitHubIssueOptions,
} from "./map-github-issue";
