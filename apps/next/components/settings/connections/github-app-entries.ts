import {
  githubApp,
  githubAppOperationPermission,
  type GitHubAppPermissionLevel,
} from "@scarn/sdk/connectors";

export type GitHubAppPermission = {
  permission: string;
  level: GitHubAppPermissionLevel;
};

/** One webhook or operation the GitHub App offers, and the App permission it needs. */
export type GitHubAppEntry = GitHubAppPermission & {
  kind: "webhook" | "operation";
  name: string;
  /** The HTTP method of an operation; null for a webhook. */
  method: string | null;
  description: string;
  needsApproval: boolean;
};

export type GitHubAppAccessFilter = "all" | "read" | "write";

const LEVEL_RANK: Record<GitHubAppPermissionLevel, number> = {
  read: 1,
  write: 2,
};

/**
 * Whether `entry` waits on a pending permission. The contract reports one
 * level per permission (the highest an operation needs), so a pending
 * `write` marks that permission's read entries too.
 */
const waitsOn = (
  entry: GitHubAppPermission,
  missing: readonly GitHubAppPermission[],
) =>
  missing.some(
    (pending) =>
      pending.permission === entry.permission &&
      LEVEL_RANK[pending.level] >= LEVEL_RANK[entry.level],
  );

/** The App permission each webhook event needs; mirrors core's `GITHUB_EVENT_REQUIRED_PERMISSIONS`. */
const WEBHOOK_PERMISSIONS: Record<keyof typeof githubApp.events, string> = {
  issues: "issues",
  issue_comment: "issues",
  pull_request: "pull_requests",
  workflow_run: "actions",
  check_suite: "checks",
  check_run: "checks",
};

const webhookPermission = (name: string): string =>
  Object.hasOwn(WEBHOOK_PERMISSIONS, name)
    ? WEBHOOK_PERMISSIONS[name as keyof typeof WEBHOOK_PERMISSIONS]
    : "metadata";

/** Every webhook, then every operation, with what each needs and whether it waits on approval. */
export function githubAppEntries(
  missing: readonly GitHubAppPermission[],
): GitHubAppEntry[] {
  const webhooks = Object.entries(githubApp.events).map(
    ([name, event]): GitHubAppEntry => {
      const need = {
        permission: webhookPermission(name),
        level: "read" as const,
      };
      return {
        kind: "webhook",
        name,
        method: null,
        description: `Starts automations on ${event}`,
        ...need,
        needsApproval: waitsOn(need, missing),
      };
    },
  );
  const operations =
    githubApp.backend.type === "http-api" ? githubApp.backend.operations : [];
  return [
    ...webhooks,
    ...operations.flatMap((operation): GitHubAppEntry[] => {
      const requirement = githubAppOperationPermission(operation.name);
      const [permission, level] = Object.entries(requirement ?? {})[0] ?? [];
      if (!permission || !level) return [];
      const need = { permission, level };
      return [
        {
          kind: "operation",
          name: operation.name,
          method: operation.method,
          description: operation.description,
          ...need,
          needsApproval: waitsOn(need, missing),
        },
      ];
    }),
  ];
}

export function filterGitHubAppEntries(
  entries: readonly GitHubAppEntry[],
  query: string,
  access: GitHubAppAccessFilter,
): GitHubAppEntry[] {
  const needle = query.trim().toLowerCase();
  return entries.filter(
    (entry) =>
      (access === "all" || entry.level === access) &&
      [entry.name, entry.description, entry.permission].some((text) =>
        text.toLowerCase().includes(needle),
      ),
  );
}
