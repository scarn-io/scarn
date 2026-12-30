/**
 * `@scarn/sdk/library/github`: GitHub integration rules, issue imports and
 * the steps of the `scarn/github-ci` entry.
 */
export {
  githubIssueImport,
  type GitHubIssueImportOptions,
  type GitHubIssueImportScheduleOptions,
  type GitHubIssueImportStep,
} from "./github-issue-import";
export {
  githubCiCompleteCheck,
  githubCiCreateCheck,
  githubCiRunCommands,
  type GitHubCiCompleteCheckOptions,
  type GitHubCiCreateCheckOptions,
  type GitHubCiRunCommandsOptions,
  type GitHubCiRuntime,
} from "./ci-steps";
export type { GitHubAuth } from "./auth";
export { onWorkflowFailed, type OnWorkflowFailedOptions } from "./event-rules";
export {
  mapGitHubIssue,
  type GitHubIssue,
  type GitHubWorkItem,
  type MapGitHubIssueOptions,
} from "./map-github-issue";
