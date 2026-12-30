import type { ProjectConnectorContract } from "@scarn/api/frontend-contracts";
import { githubApp } from "@scarn/sdk/connectors";
import type {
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
import { bitbucketRow, keyOnlyWebhooks } from "./token-webhooks";
import { githubAppRow } from "./github-app-row";
import { FLAG_LABELS, plural, startsAutomationLines } from "./row-helpers";

export type {
  Capability,
  CapabilityKey,
  CapabilityState,
  ConnectMethod,
  ConnectionTarget,
  ConnectionsInput,
  GitHubAppView,
  RowFlag,
  RowSource,
  ServiceRow,
  StepConnectorUsage,
} from "./connection-types";
export { toolsPurpose } from "./tools-capability";
export {
  GITHUB_APP_ALSO,
  GITHUB_APP_OPERATION_COUNT,
  GITHUB_APP_WEBHOOK_COUNT,
} from "./github-app-row";
export { FLAG_LABELS, plural };

export const CAPABILITY_LABELS: Record<CapabilityKey, string> = {
  webhooks: "Webhooks",
  tools: "Tools",
};

export const SOURCE_LABELS: Record<ServiceRow["source"], string> = {
  catalog: "Catalog",
  project: "From your repo",
  custom: "Custom",
};

/** A project connector's row key can't collide with a catalog service's. */
export const connectorRowKey = (connector: ProjectConnectorContract) =>
  connector.source === "project" ? `project-${connector.id}` : connector.id;

/** Catalog connectors whose row is built from the project's integrations, not from the connector list. */
const INTEGRATION_ROW_CONNECTORS = new Set(["bitbucket", githubApp.id]);

function slackRow(input: ConnectionsInput): ServiceRow {
  const installs = input.slackIntegrations;
  const unfinished = installs.some(
    (install) => !install.setup.installed || install.status !== "active",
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
            : plural(installs.length, "workspace"),
        signsInWith: "the Scarn Slack app, added to your workspace",
        details: [
          ...installs.flatMap((install) =>
            install.lastError ? [install.lastError] : [],
          ),
          ...startsAutomationLines(input.automations, "integrations.slack."),
        ],
        action: unfinished
          ? "Add Scarn to Slack again"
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
    githubAppRow(input),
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
    if (
      connector.source === "catalog" &&
      INTEGRATION_ROW_CONNECTORS.has(connector.id)
    )
      continue;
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
