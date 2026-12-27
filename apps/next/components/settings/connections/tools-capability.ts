import type {
  ManagedConnectionContract,
  ProjectConnectorContract,
} from "@scarn/api/frontend-contracts";
import { STATE_LABELS } from "../project-mcp-connection-messages";
import type {
  Capability,
  CapabilityState,
  ConnectMethod,
} from "./connection-types";

export const toolsPurpose = (service: string) =>
  `Steps and chats can use ${service}'s tools while they run.`;

export const managedCapabilityState = (
  state: ManagedConnectionContract["state"],
): CapabilityState =>
  state === "disconnected" ? "off" : state === "ready" ? "on" : "attention";

export const connectionAccounts = (connection: ManagedConnectionContract) =>
  [connection.account, connection.candidate?.account]
    .flatMap((account) =>
      account ? [account.userName, account.workspaceName] : [],
    )
    .filter((name): name is string => name !== null);

/** A key the API answered 401 to since it was last saved. */
export const keyRejected = (connection: ManagedConnectionContract) =>
  Boolean(connection.keyRejectedAt) && connection.state !== "disconnected";

export function customToolsCapability(
  connection: ManagedConnectionContract,
): Capability {
  const rejected = keyRejected(connection);
  const http = connection.kind === "http";
  return {
    key: "tools",
    purpose: toolsPurpose(connection.label),
    methods: connection.suppliedClient
      ? []
      : connection.key
        ? [
            {
              type: "apiKey",
              id: connection.key.method,
              label: "API key",
              fields: Object.keys(connection.key.fields).map((name) => ({
                name,
                label: name,
              })),
            },
          ]
        : [{ type: "popup", id: "oauth" }],
    state: rejected ? "attention" : managedCapabilityState(connection.state),
    summary: rejected ? "Key rejected" : STATE_LABELS[connection.state],
    signsInWith: connection.suppliedClient
      ? "the supplied client, signed in from the CLI"
      : http
        ? `an HTTP API at ${connection.resource}`
        : `a custom MCP server at ${connection.resource}`,
    details: [...(http ? ["HTTP API"] : []), ...connectionAccounts(connection)],
    action: rejected
      ? "Save a new key"
      : connection.state === "ready"
        ? null
        : connection.state === "awaiting_confirmation" || connection.candidate
          ? "Confirm account"
          : connection.suppliedClient
            ? "Reconnect from the CLI"
            : "Reconnect",
    targets: [{ type: "mcp", connection }],
  };
}

export function agentToolsCapability(
  connector: ProjectConnectorContract | undefined,
  mcpConnections: readonly ManagedConnectionContract[],
): Capability | null {
  if (!connector) return null;
  const connections = mcpConnections.filter(
    (connection) =>
      connection.preset === connector.id ||
      connection.id === connector.connection?.id,
  );
  const fallback =
    connector.connection &&
    !connections.some(
      (connection) => connection.id === connector.connection?.id,
    )
      ? connector.connection
      : null;
  const states = [
    ...connections.map((connection) => connection.state),
    ...(fallback ? [fallback.state] : []),
  ];
  const attention = states.some(
    (state) => managedCapabilityState(state) === "attention",
  );
  const serving = states.includes("ready");
  const methods = connector.methods.flatMap((method): ConnectMethod[] => {
    if (!method.available) return [];
    if (method.type === "oauth") return [{ type: "popup", id: method.id }];
    if (method.type === "apiKey")
      return [
        {
          type: "apiKey",
          id: method.id,
          label: method.label ?? "API key",
          fields: method.fields,
        },
      ];
    return [];
  });
  return {
    key: "tools",
    purpose: toolsPurpose(connector.label),
    methods,
    state: attention ? "attention" : serving ? "on" : "off",
    summary: attention
      ? "Needs attention"
      : serving
        ? "Connected"
        : "Not set up",
    signsInWith: methods.length
      ? methods
          .map((method) =>
            method.type === "popup"
              ? `your ${connector.label} account`
              : method.label,
          )
          .join(" or ")
      : connector.isSetOnEachMachine
        ? "each machine's configuration"
        : "no sign-in method available",
    details: [
      connector.description,
      ...connections.map(
        (connection) =>
          `${connection.label}: ${STATE_LABELS[connection.state]}${connectionAccounts(connection).length ? ` (${connectionAccounts(connection).join(", ")})` : ""}`,
      ),
      ...(fallback ? [STATE_LABELS[fallback.state]] : []),
      ...(connector.machineOverrides
        ? [
            `${String(connector.machineOverrides)} machines use their own key instead.`,
          ]
        : []),
    ],
    action: attention
      ? "Manage connections"
      : serving || !methods.length
        ? null
        : "Sign in",
    targets: [
      ...connections.map((connection) => ({
        type: "mcp" as const,
        connection,
      })),
      ...(fallback
        ? [{ type: "connector" as const, connection: fallback }]
        : []),
    ],
    connector,
  };
}
