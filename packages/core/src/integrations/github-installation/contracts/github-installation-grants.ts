import {
  githubAppOperationPermissions,
  type GitHubAppPermissionLevel,
} from "@scarn/sdk/connectors";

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
  check_run: ["checks"],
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

const GRANT_LEVEL_RANK: Readonly<Record<string, number>> = {
  read: 1,
  write: 2,
  admin: 3,
};

const grantSatisfies = (
  granted: string | undefined,
  required: GitHubAppPermissionLevel,
): boolean =>
  (GRANT_LEVEL_RANK[granted ?? ""] ?? 0) >= (GRANT_LEVEL_RANK[required] ?? 0);

export type GitHubAppOperationGrant = {
  name: string;
  permission: string;
  level: GitHubAppPermissionLevel;
  allowed: boolean;
};

export type GitHubAppOperationAccess = {
  unknown: boolean;
  operations: GitHubAppOperationGrant[];
  /** One entry per permission still to approve, at the highest level an operation needs. */
  missing: { permission: string; level: GitHubAppPermissionLevel }[];
};

/**
 * Which `github-app` connector operations the installation's recorded grants
 * allow. An operation needs approval while the grant is below its level
 * (admin ≥ write > read). Unknown grants report `unknown: true` and allow
 * nothing, rather than pretending the App holds what it asks for.
 */
export const githubAppOperationAccess = (
  grants: GitHubInstallationGrants | null,
  operationPermissions: Readonly<
    Record<string, Readonly<Partial<Record<string, GitHubAppPermissionLevel>>>>
  > = githubAppOperationPermissions,
): GitHubAppOperationAccess => {
  const operations = Object.entries(operationPermissions).flatMap(
    ([name, requirement]) =>
      Object.entries(requirement).flatMap(([permission, level]) =>
        level === undefined
          ? []
          : [
              {
                name,
                permission,
                level,
                allowed: grantSatisfies(grants?.permissions[permission], level),
              },
            ],
      ),
  );
  const missing = new Map<string, GitHubAppPermissionLevel>();
  for (const operation of operations) {
    if (operation.allowed) continue;
    if (missing.get(operation.permission) !== "write") {
      missing.set(operation.permission, operation.level);
    }
  }
  return {
    unknown: grants === null,
    operations,
    missing: [...missing].map(([permission, level]) => ({ permission, level })),
  };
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
