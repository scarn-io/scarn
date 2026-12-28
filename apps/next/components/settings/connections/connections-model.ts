import { z } from "zod";
import type { ProjectConnectorContract } from "@scarn/api/frontend-contracts";
import type {
  Capability,
  CapabilityKey,
  CapabilityState,
  ConnectionsInput,
  RowFlag,
  ServiceRow,
} from "./connection-types";
import {
  agentToolsCapability,
  connectionAccounts,
  connectionOfConnector,
  customToolsCapability,
  needsApproval,
} from "./tools-capability";
import {
  bitbucketRow,
  GITHUB_TOKEN_WARNING,
  keyOnlyWebhooks,
  keyWebhooksOff,
} from "./token-webhooks";

export type {
  Capability,
  CapabilityKey,
  CapabilityState,
  ConnectMethod,
  ConnectionTarget,
  ConnectionsInput,
  RowFlag,
  RowSource,
  ServiceRow,
} from "./connection-types";
export { toolsPurpose } from "./tools-capability";

export const CAPABILITY_LABELS: Record<CapabilityKey, string> = {
  webhooks: "Webhooks",
  tools: "Tools",
};

export const SOURCE_LABELS: Record<ServiceRow["source"], string> = {
  catalog: "Catalog",
  project: "From your repo",
  custom: "Custom",
};

export const FLAG_LABELS: Record<RowFlag, string> = {
  needs_approval: "Needs approval",
  orphaned: "No longer in code",
  set_on_each_machine: "Set on each machine",
};

/** A project connector's row key can't collide with a catalog service's. */
export const connectorRowKey = (connector: ProjectConnectorContract) =>
  connector.source === "project" ? `project-${connector.id}` : connector.id;

export const plural = (count: number, word: string) =>
  `${String(count)} ${word}${count === 1 ? "" : "s"}`;

const ruleEventsSchema = z.object({
  rules: z.array(z.object({ event: z.string() }).loose()),
});

const automationsListening = (
  automations: ConnectionsInput["automations"],
  prefix: string,
) =>
  automations
    .filter((automation) => {
      if (!automation.enabled) return false;
      const parsed = ruleEventsSchema.safeParse(
        automation.latestVersion?.document,
      );
      return (
        parsed.success &&
        parsed.data.rules.some((rule) => rule.event.startsWith(prefix))
      );
    })
    .map(
      (automation) =>
        `Starts automation: ${automation.title ?? automation.key}`,
    );

const integrationDetails = (integrations: ConnectionsInput["integrations"]) =>
  integrations.flatMap((integration) => [
    ...(integration.status !== "active"
      ? [`${integration.id}: Import ${integration.status}`]
      : []),
    ...(integration.lastError ? [integration.lastError] : []),
  ]);

function githubRow(input: ConnectionsInput): ServiceRow {
  const apps = input.integrations.filter(
    (integration) => integration.kind === "github_app",
  );
  const tokens = input.integrations.filter(
    (integration) => integration.kind === "github_token",
  );
  const integrations = [...apps, ...tokens];
  const notApproved = apps.filter((app) => app.repoAccess?.contents === "none");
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
  const webhooks: Capability = {
    key: "webhooks",
    purpose:
      "Installs the Scarn GitHub App: GitHub events start automations, and runs get git access to the repositories you pick.",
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
        : notApproved.length || unhealthy
          ? "attention"
          : "on",
    summary: tokenOnly
      ? "Off: connected with a token"
      : !apps.length
        ? "Not installed"
        : notApproved.length
          ? "Repository access not approved"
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
      ...(apps.length
        ? automationsListening(input.automations, "integrations.github.")
        : []),
    ],
    action: notApproved.length
      ? "Approve repository access on GitHub"
      : !apps.length && input.githubAppConfigured
        ? "Install the GitHub App"
        : unhealthy
          ? "Manage imports"
          : null,
    targets: integrations.map((integration) => ({
      type: "integration",
      integration,
    })),
  };
  return {
    key: "github",
    label: "GitHub",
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
    flags: [],
  };
}

function slackRow(input: ConnectionsInput): ServiceRow {
  const installs = input.slackIntegrations;
  const unfinished = installs.some(
    (install) =>
      !install.setup.installed ||
      !install.setup.channelsChosen ||
      install.setup.botInChannels === false ||
      install.status !== "active",
  );
  return {
    key: "slack",
    label: "Slack",
    accounts: installs.map((install) => install.teamName ?? install.teamId),
    capabilities: [
      {
        key: "webhooks",
        purpose:
          "Adds the Scarn Slack app: people can mention Scarn in channels, and mentions can start automations.",
        methods: input.slackConfigured
          ? [{ type: "popup", id: "slack", install: true }]
          : [],
        state: !installs.length ? "off" : unfinished ? "attention" : "on",
        summary: !installs.length
          ? "Not added"
          : unfinished
            ? "Finish setup"
            : plural(
                installs.reduce(
                  (count, install) => count + install.channels.length,
                  0,
                ),
                "channel",
              ),
        signsInWith: "the Scarn Slack app, added to your workspace",
        details: [
          ...installs.flatMap((install) => [
            ...install.channels.map(
              (channel) =>
                `${install.teamName ?? install.teamId}: #${channel.name}`,
            ),
            ...(install.lastError ? [install.lastError] : []),
          ]),
          ...automationsListening(input.automations, "integrations.slack."),
        ],
        action: unfinished
          ? "Choose channels and invite the bot"
          : !installs.length && input.slackConfigured
            ? "Add Scarn to Slack"
            : null,
        targets: installs.map((integration) => ({
          type: "slack",
          integration,
        })),
      },
    ],
    source: "catalog",
    flags: [],
  };
}

function connectorFlags(
  connector: ProjectConnectorContract,
  connections: ConnectionsInput["mcpConnections"],
) {
  const flags: RowFlag[] = [];
  if (
    needsApproval(
      connector,
      connections.filter((connection) =>
        connectionOfConnector(connection, connector),
      ),
    )
  )
    flags.push("needs_approval");
  if (connector.orphaned) flags.push("orphaned");
  if (connector.isSetOnEachMachine) flags.push("set_on_each_machine");
  return flags;
}

/** The complete catalog for the picker, including services not connected yet. */
export function buildAllServices(input: ConnectionsInput): ServiceRow[] {
  const jira = input.integrations.filter(
    (integration) => integration.kind === "jira",
  );
  const rows: ServiceRow[] = [
    githubRow(input),
    slackRow(input),
    {
      key: "atlassian",
      label: "Jira & Confluence",
      accounts: [
        ...new Set(
          jira.map(
            (integration) =>
              `${new URL(integration.externalScope.baseUrl).host} (API token)`,
          ),
        ),
      ],
      capabilities: [keyOnlyWebhooks("Jira", jira)],
      source: "catalog",
      flags: [],
    },
    bitbucketRow(input),
  ];
  for (const connector of input.connectors) {
    if (connector.id === "bitbucket") continue;
    const tools = agentToolsCapability(connector, input.mcpConnections);
    if (!tools) continue;
    const key = connectorRowKey(connector);
    const existing = rows.find((row) => row.key === key);
    const accounts = input.mcpConnections
      .filter((connection) => connectionOfConnector(connection, connector))
      .flatMap(connectionAccounts);
    if (existing) {
      existing.capabilities.push(tools);
      existing.accounts.push(...accounts);
      existing.flags.push(...connectorFlags(connector, input.mcpConnections));
    } else {
      rows.push({
        key,
        label: connector.label,
        accounts,
        capabilities: [tools],
        source: connector.source,
        flags: connectorFlags(connector, input.mcpConnections),
      });
    }
  }
  for (const connection of input.mcpConnections) {
    if (connection.preset !== null || connection.projectConnectorId) continue;
    if (
      rows.some((row) =>
        row.capabilities.some((capability) =>
          capability.targets.some(
            (target) =>
              target.type === "mcp" && target.connection.id === connection.id,
          ),
        ),
      )
    )
      continue;
    rows.push({
      key: `custom-${connection.id}`,
      label: connection.label,
      accounts: [...new Set(connectionAccounts(connection))],
      capabilities: [customToolsCapability(connection)],
      source: "custom",
      flags: [],
    });
  }
  return rows;
}

export const isConnectedRow = (row: ServiceRow): boolean =>
  row.capabilities.some((capability) => capability.state !== "off");

/** Project connectors stay listed before they're connected: the project's code asks for them. */
export const isListedRow = (row: ServiceRow): boolean =>
  row.source === "project" || isConnectedRow(row);

export const buildConnectedRows = (input: ConnectionsInput): ServiceRow[] =>
  buildAllServices(input).filter(isListedRow);

/** Disabled webhooks require attention even while token imports still work. */
export function rowStatus(
  row: ServiceRow,
): Exclude<CapabilityState, "disabled"> {
  if (
    row.capabilities.some(
      (capability) =>
        capability.state === "attention" || capability.state === "disabled",
    )
  )
    return "attention";
  return row.capabilities.some((capability) => capability.state === "on")
    ? "on"
    : "off";
}
