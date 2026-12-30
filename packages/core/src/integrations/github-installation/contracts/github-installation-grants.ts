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

export type GitHubContentsAccess = "read" | "write";

/**
 * Whether the installation's recorded grants include Repository → Contents at
 * `access` or above. Unknown grants (never observed) and rows recorded before
 * the App asked for `contents` both answer false.
 */
export const installationGrantsContents = (
  grants: GitHubInstallationGrants | null,
  access: GitHubContentsAccess,
): boolean => {
  const level = grants?.permissions["contents"];
  if (access === "read") return level === "read" || level === "write";
  return level === "write";
};

/**
 * The Repository → Contents level the installation's recorded grants hold:
 * `none` when unknown or never granted.
 */
export const installationContentsAccess = (
  grants: GitHubInstallationGrants | null,
): "none" | GitHubContentsAccess =>
  installationGrantsContents(grants, "write")
    ? "write"
    : installationGrantsContents(grants, "read")
      ? "read"
      : "none";

/**
 * The GitHub page where an owner reviews the installation's permissions:
 * the organization's installation settings for an organization account,
 * the user's otherwise.
 */
export const githubInstallationSettingsUrl = (
  installationId: string,
  account: {
    accountType: "User" | "Organization" | null;
    accountLogin: string | null;
  } | null,
): string => {
  const accountPath =
    account?.accountType === "Organization" && account.accountLogin
      ? `organizations/${encodeURIComponent(account.accountLogin)}/settings`
      : "settings";
  return `https://github.com/${accountPath}/installations/${encodeURIComponent(installationId)}`;
};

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
