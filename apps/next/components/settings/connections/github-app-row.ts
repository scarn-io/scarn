import {
  githubApp,
  githubAppOperationPermissions,
} from "@scarn/sdk/connectors";
import type {
  Capability,
  ConnectionsInput,
  GitHubAppView,
  PendingPermission,
  ServiceRow,
} from "./connection-types";
import {
  automationsListening,
  FLAG_LABELS,
  integrationDetails,
  plural,
} from "./row-helpers";
import { GITHUB_TOKEN_WARNING, keyWebhooksOff } from "./token-webhooks";

export const GITHUB_APP_WEBHOOK_COUNT = Object.keys(githubApp.events).length;
export const GITHUB_APP_OPERATION_COUNT = Object.keys(
  githubAppOperationPermissions,
).length;
export const GITHUB_APP_ALSO =
  "Also: clone and push repositories · import issues";

/** One entry per permission, at the highest level any installation waits on. */
const mergedMissing = (
  installations: GitHubAppView["installations"],
): PendingPermission[] => {
  const levels = new Map<string, PendingPermission["level"]>();
  for (const { missingPermissions } of installations)
    for (const { permission, level } of missingPermissions)
      if (levels.get(permission) !== "write") levels.set(permission, level);
  return [...levels].map(([permission, level]) => ({ permission, level }));
};

/**
 * The project's GitHub App: its `github_app` integrations are the
 * connection (there's no stored connection and no Disconnect). The
 * `github_token` integration stays here as the token way to import issues.
 */
export function githubAppRow(input: ConnectionsInput): ServiceRow {
  const apps = input.integrations.filter(
    (integration) => integration.kind === "github_app",
  );
  const tokens = input.integrations.filter(
    (integration) => integration.kind === "github_token",
  );
  const integrations = [...apps, ...tokens];
  const notApproved = apps.filter((app) => app.repoAccess?.contents === "none");
  const installations = apps.map((app) => ({
    installationId: app.installationId,
    settingsUrl: app.repoAccess?.installationSettingsUrl ?? null,
    missingPermissions: app.repoAccess?.missingPermissions ?? [],
  }));
  const pending = installations.filter(
    (installation) => installation.missingPermissions.length > 0,
  );
  const unhealthy = integrations.some(
    (integration) => integration.status !== "active",
  );
  const tokenOnly = apps.length === 0 && tokens.length > 0;
  const repos = [
    ...new Set(
      apps.flatMap((app) =>
        app.externalScope.repos.map((repo) => repo.fullName),
      ),
    ),
  ];
  const view: GitHubAppView = {
    installations,
    missingPermissions: mergedMissing(installations),
    webhookCount: GITHUB_APP_WEBHOOK_COUNT,
    operationCount: GITHUB_APP_OPERATION_COUNT,
    also: GITHUB_APP_ALSO,
    usedBy: {
      automations: apps.length
        ? automationsListening(input.automations, "integrations.github.")
        : [],
      steps: (input.steps ?? [])
        .filter((step) => step.connectorIds.includes(githubApp.id))
        .map(({ key, name }) => ({ key, name })),
    },
  };
  const webhooks: Capability = {
    key: "webhooks",
    purpose:
      "Installs the Scarn GitHub App: GitHub events start automations, steps call GitHub as the App, and runs get git access to the repositories you pick.",
    methods: [
      ...(input.githubAppConfigured
        ? [{ type: "popup" as const, id: "github_app", install: true }]
        : []),
      {
        type: "apiKey",
        id: "github_token",
        label: "Personal access token",
        fields: [
          { name: "token", label: "Personal access token" },
          { name: "repos", label: "Repositories" },
        ],
        warning: GITHUB_TOKEN_WARNING,
      },
    ],
    state: tokenOnly
      ? "disabled"
      : !apps.length
        ? "off"
        : notApproved.length || pending.length || unhealthy
          ? "attention"
          : "on",
    summary: tokenOnly
      ? "Off: connected with a token"
      : !apps.length
        ? "Not installed"
        : notApproved.length
          ? "Repository access not approved"
          : pending.length
            ? FLAG_LABELS.needs_approval
            : unhealthy
              ? "Needs attention"
              : plural(repos.length, "repo"),
    ...(tokenOnly
      ? {
          disabledReason: keyWebhooksOff(
            "GitHub",
            "a personal access token",
            input.githubAppConfigured
              ? "Install the Scarn GitHub App to turn them on; you can remove the token afterwards."
              : "This server has no GitHub App set up, so ask an admin to configure one.",
          ),
        }
      : {}),
    signsInWith: input.githubAppConfigured
      ? "the Scarn GitHub App, installed on your organization's repositories"
      : "the GitHub App, which isn't set up on this server",
    details: [
      ...apps.flatMap((app) => [
        ...app.externalScope.repos.map((repo) => repo.fullName),
        app.repoAccess?.contents === "none"
          ? `${app.installationId}: An owner must approve Repository contents permission.`
          : app.repoAccess?.contents === "write"
            ? `${app.installationId}: Runs can read and push`
            : app.repoAccess?.contents === "read"
              ? `${app.installationId}: Runs can read, not push`
              : `${app.installationId}: Repository access hasn't been checked`,
      ]),
      ...tokens.flatMap((token) =>
        token.externalScope.repos.map(
          (repo) => `${repo.fullName} (personal access token)`,
        ),
      ),
      ...integrationDetails(integrations),
    ],
    action: notApproved.length
      ? "Approve repository access on GitHub"
      : pending.length
        ? "Review permissions on GitHub"
        : !apps.length && input.githubAppConfigured
          ? "Install the GitHub App"
          : unhealthy
            ? "Manage imports"
            : null,
    targets: integrations.map((integration) => ({
      type: "integration",
      integration,
    })),
    githubApp: view,
  };
  return {
    key: githubApp.id,
    label: githubApp.label,
    accounts: [
      ...new Set(
        apps.flatMap((app) =>
          app.externalScope.repos.map(
            (repo) =>
              `${repo.fullName.split("/")[0] ?? repo.fullName} (GitHub App)`,
          ),
        ),
      ),
      ...(tokens.length ? ["Personal access token"] : []),
    ],
    capabilities: [webhooks],
    source: "catalog",
    flags: pending.length ? ["needs_approval"] : [],
  };
}
