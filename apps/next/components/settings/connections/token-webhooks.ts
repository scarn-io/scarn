import type {
  Capability,
  ConnectMethod,
  ConnectionsInput,
  ServiceRow,
} from "./connection-types";

export const GITHUB_TOKEN_WARNING =
  "GitHub only sends webhooks to the Scarn GitHub App. With a token, runs can use your repositories, but GitHub events won't start automations.";

export const keyWebhooksOff = (service: string, keyName: string, fix: string) =>
  `Webhooks are off because ${service} is connected with ${keyName}. ${service} can't send events to a key, so automations with ${service} triggers won't start. ${fix}`;

export function keyOnlyWebhooks(
  service: "Jira" | "Bitbucket",
  integrations: ConnectionsInput["integrations"],
): Capability {
  const connected = integrations.length > 0;
  const warning = `${service} can't send webhooks to an API token. Scarn will import issues on a schedule instead, and ${service} events won't start automations.`;
  const fields: Extract<ConnectMethod, { type: "apiKey" }>["fields"] =
    service === "Jira"
      ? [
          { name: "baseUrl", label: "Site URL" },
          { name: "email", label: "Email" },
          { name: "token", label: "API token" },
          { name: "projectKeys", label: "Project keys" },
        ]
      : [
          { name: "email", label: "Email" },
          { name: "token", label: "API token" },
          { name: "repos", label: "Repositories" },
        ];
  return {
    key: "webhooks",
    purpose: `${service} tells Scarn when issues change, so automations can run.`,
    methods: [
      {
        type: "apiKey",
        id: service.toLowerCase(),
        label: `${service} API token`,
        fields,
        warning,
      },
    ],
    state: connected ? "disabled" : "off",
    summary: connected ? "Off: connected with a token" : "Not set up",
    signsInWith: "your API token, optionally saved in personal API keys",
    details: integrations.flatMap((integration) => [
      integration.kind === "jira"
        ? `${integration.externalScope.baseUrl}: ${integration.externalScope.projectKeys.join(", ")}`
        : integration.externalScope.repos
            .map((repo) => repo.fullName)
            .join(", "),
      ...(integration.status !== "active"
        ? [`Import ${integration.status}`]
        : []),
      ...(integration.lastError ? [integration.lastError] : []),
    ]),
    action: null,
    ...(connected
      ? {
          disabledReason: keyWebhooksOff(
            service,
            "an API token",
            `There's no Scarn app for ${service} yet, so issues are imported on a schedule instead.`,
          ),
        }
      : {}),
    targets: integrations.map((integration) => ({
      type: "integration",
      integration,
    })),
  };
}

export function bitbucketRow(input: ConnectionsInput): ServiceRow {
  const integrations = input.integrations.filter(
    (integration) => integration.kind === "bitbucket",
  );
  return {
    key: "bitbucket",
    label: "Bitbucket",
    accounts: [
      ...new Set(
        integrations.flatMap((integration) =>
          integration.externalScope.repos.map((repo) => repo.workspace),
        ),
      ),
    ],
    capabilities: [keyOnlyWebhooks("Bitbucket", integrations)],
    source: "catalog",
    flags: [],
  };
}
