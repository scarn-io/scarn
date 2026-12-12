export type GitHubInstallationGrants = {
  permissions: Record<string, string>;
  events: string[];
};

export const GITHUB_EVENT_REQUIRED_PERMISSIONS = {
  issues: ["issues"],
  issue_comment: ["issues"],
  pull_request: ["pull_requests"],
  workflow_run: ["actions"],
  check_suite: ["checks"],
} as const;

export type GitHubGrantedEvent = keyof typeof GITHUB_EVENT_REQUIRED_PERMISSIONS;
export type GitHubGrantEventInput =
  GitHubGrantedEvent | `integrations.github.${GitHubGrantedEvent}`;

/** Unknown grants are not evidence that an installation can deliver an event. */
export const missingGitHubEventGrants = (
  grants: GitHubInstallationGrants | null,
  event: GitHubGrantEventInput,
): { unknown: boolean; events: string[]; permissions: string[] } => {
  const webhookEvent = event.replace(
    "integrations.github.",
    "",
  ) as GitHubGrantedEvent;
  return {
    unknown: grants === null,
    events: grants?.events.includes(webhookEvent) ? [] : [webhookEvent],
    permissions: GITHUB_EVENT_REQUIRED_PERMISSIONS[webhookEvent].filter(
      (permission) =>
        !["read", "write", "admin"].includes(
          grants?.permissions[permission] ?? "",
        ),
    ),
  };
};
