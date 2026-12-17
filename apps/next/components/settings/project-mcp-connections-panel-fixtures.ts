import type {
  ManagedConnectionPresetContract,
  ProjectConnectorContract,
  ProjectConnectorMethodContract,
} from "@scarn/api/frontend-contracts";

/** Presets and catalog connectors the connections panel tests render. */

export const NOTION_PRESET: ManagedConnectionPresetContract = {
  key: "notion",
  label: "Notion",
  resource: "https://mcp.notion.com/mcp",
  removalUrl: "https://www.notion.so/profile/integrations",
};

export const ACME_PRESET: ManagedConnectionPresetContract = {
  key: "acme-docs",
  label: "Acme docs",
  resource: "https://mcp.acme.example/mcp",
  removalUrl: null,
};

export const OAUTH_METHOD: ProjectConnectorMethodContract = {
  id: "oauth",
  type: "oauth",
  label: null,
  fields: [],
  available: true,
  unavailableReason: null,
  unavailableMessage: null,
};

export const DATADOG_TOKEN_METHOD: ProjectConnectorMethodContract = {
  id: "token",
  type: "apiKey",
  label: "Personal or service access token",
  fields: [{ name: "token", label: "Access token", env: "DD_ACCESS_TOKEN" }],
  available: true,
  unavailableReason: null,
  unavailableMessage: null,
};

export const DATADOG_KEYS_METHOD: ProjectConnectorMethodContract = {
  id: "keys",
  type: "apiKey",
  label: "API and application keys (not recommended)",
  fields: [
    { name: "apiKey", label: "API key", env: "DD_API_KEY" },
    { name: "appKey", label: "Application key", env: "DD_APPLICATION_KEY" },
  ],
  available: true,
  unavailableReason: null,
  unavailableMessage: null,
};

export const buildConnector = (
  overrides: Partial<ProjectConnectorContract> = {},
): ProjectConnectorContract => ({
  id: "notion",
  label: "Notion",
  description: "Search and edit Notion pages.",
  options: [],
  methods: [OAUTH_METHOD],
  signsIn: true,
  isSetOnEachMachine: false,
  oauthStartable: true,
  connection: null,
  machineOverrides: 0,
  ...overrides,
});

export const NOTION_CONNECTOR = buildConnector();

export const ACME_CONNECTOR = buildConnector({
  id: "acme-docs",
  label: "Acme docs",
  description: "Read Acme's docs.",
});

export const DATADOG_CONNECTOR = buildConnector({
  id: "datadog",
  label: "Datadog",
  description: "Query Datadog logs, metrics and traces.",
  options: [
    {
      name: "site",
      label: "Datadog site",
      env: "DD_SITE",
      default: "datadoghq.com",
      choices: { "datadoghq.com": "US1", "datadoghq.eu": "EU1" },
    },
  ],
  methods: [DATADOG_TOKEN_METHOD, DATADOG_KEYS_METHOD],
  oauthStartable: false,
});

export const PLAYWRIGHT_CONNECTOR = buildConnector({
  id: "playwright",
  label: "Playwright",
  description: "Drive a browser.",
  methods: [
    {
      id: "none",
      type: "none",
      label: null,
      fields: [],
      available: true,
      unavailableReason: null,
      unavailableMessage: null,
    },
  ],
  signsIn: false,
  isSetOnEachMachine: true,
  oauthStartable: false,
});
