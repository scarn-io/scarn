import type {
  AutomationListItemContract,
  IssueTrackerProjectIntegrationContract,
  ManagedConnectionContract,
  ProjectConnectorContract,
  SlackProjectIntegrationContract,
} from "@scarn/api/frontend-contracts";

export type CapabilityKey = "webhooks" | "tools";
export type CapabilityState = "on" | "attention" | "disabled" | "off";

/** Method ids and targets let consumers dispatch without inferring from copy. */
export type ConnectMethod =
  | { type: "popup"; id: string; install?: boolean }
  | {
      type: "apiKey";
      id: string;
      label: string;
      fields: { name: string; label: string; env?: string }[];
      warning?: string;
    };

export type ConnectionTarget =
  | { type: "integration"; integration: IssueTrackerProjectIntegrationContract }
  | { type: "slack"; integration: SlackProjectIntegrationContract }
  | { type: "mcp"; connection: ManagedConnectionContract }
  | {
      type: "connector";
      connection: NonNullable<ProjectConnectorContract["connection"]>;
    };

export type Capability = {
  key: CapabilityKey;
  purpose: string;
  methods: ConnectMethod[];
  state: CapabilityState;
  summary: string;
  signsInWith: string;
  details: string[];
  action: string | null;
  disabledReason?: string;
  /** Why the capability can't be connected when it has no methods. */
  unavailableText?: string;
  targets: ConnectionTarget[];
  connector?: ProjectConnectorContract;
};

/** Where a row comes from: Scarn's catalog, the project's code, or a URL saved in the app. */
export type RowSource = "catalog" | "project" | "custom";

export type RowFlag = "needs_approval" | "orphaned" | "set_on_each_machine";

export type ServiceRow = {
  key: string;
  label: string;
  accounts: string[];
  capabilities: Capability[];
  source: RowSource;
  flags: RowFlag[];
};

export type ConnectionsInput = {
  integrations: readonly IssueTrackerProjectIntegrationContract[];
  slackIntegrations: readonly SlackProjectIntegrationContract[];
  connectors: readonly ProjectConnectorContract[];
  mcpConnections: readonly ManagedConnectionContract[];
  automations: readonly Pick<
    AutomationListItemContract,
    "key" | "title" | "enabled" | "latestVersion"
  >[];
  githubAppConfigured: boolean;
  slackConfigured: boolean;
};
