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
  targets: ConnectionTarget[];
  connector?: ProjectConnectorContract;
};

export type ServiceRow = {
  key: string;
  label: string;
  accounts: string[];
  capabilities: Capability[];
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
