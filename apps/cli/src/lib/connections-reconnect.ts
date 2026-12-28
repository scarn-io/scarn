import { CliError } from "./cli-error";
import type {
  ConnectionsApi,
  ConnectorDefinitionChange,
  ManagedConnection,
} from "./connections-api";
import type { ProjectConnector } from "./connections-key";
import type { LoopbackSignInTarget } from "./connections-loopback";
import type { BaseReporter } from "./reporter-types";

/**
 * What `scarn connections reconnect <name>` signs in to. `<name>` is a
 * connection's name or a project connector's id. A connection whose project
 * connector's definition changed since it was approved
 * (`connector_definition_changed`, plan decision 16) shows what changed
 * first: an OAuth connection then signs in again on the new definition; a
 * key connection is saved again with `set-key`, which copies the new
 * definition, so the command prints that instead. Only URLs, header
 * templates, field names, scopes and client IDs are shown, never a secret.
 */

type Copy = ConnectorDefinitionChange["before"];

const NONE = "(none)";

const listed = (values: readonly string[] | null) =>
  values === null || values.length === 0 ? NONE : values.join(", ");

const clientText = (client: Copy["client"]) =>
  client === null
    ? "Scarn's own client"
    : `${client.clientId} (redirect ${client.redirectUri})`;

const scopesText = (scopes: Copy["scopes"]) =>
  scopes === null ? "what the server advertises" : listed(scopes);

function changedRows(
  signIn: ConnectorDefinitionChange["signIn"],
  before: Copy,
  after: Copy,
): string[] {
  const rows: string[] = [];
  const row = (what: string, was: string, now: string) => {
    if (was !== now) rows.push(`  ${what}: ${was} → ${now}`);
  };
  row("URL", before.url, after.url);
  const headers = new Set([
    ...Object.keys(before.headers ?? {}),
    ...Object.keys(after.headers ?? {}),
  ]);
  for (const header of [...headers].sort()) {
    row(
      `Header ${header}`,
      before.headers?.[header] ?? NONE,
      after.headers?.[header] ?? NONE,
    );
  }
  if (before.fields !== null || after.fields !== null) {
    row("Fields", listed(before.fields), listed(after.fields));
  }
  if (signIn === "oauth") {
    row("Scopes", scopesText(before.scopes), scopesText(after.scopes));
    row("Client", clientText(before.client), clientText(after.client));
  }
  return rows;
}

/** The lines describing what a connector's new definition changes for its connection. */
export function definitionChangeLines(
  change: ConnectorDefinitionChange,
): string[] {
  const heading = `${change.connectorId}'s definition changed since its connection was approved.`;
  const orphaned = change.orphaned
    ? [
        `${change.connectorId} is no longer in this project's code: push a file that defines it before approving.`,
      ]
    : [];
  if (change.after === null) {
    return [
      heading,
      ...orphaned,
      `The new definition can't be used for this connection: ${change.afterProblem ?? "unknown problem"}.`,
      `Fix ${change.connectorId} in your code and push again, or connect it again in Settings → Connections.`,
    ];
  }
  const rows = changedRows(change.signIn, change.before, change.after);
  return [
    heading,
    ...orphaned,
    ...(rows.length > 0
      ? ["Approved → now:", ...rows]
      : ["Nothing that needs approval differs any more."]),
  ];
}

function setKeyCommand(
  change: ConnectorDefinitionChange,
  connection: ManagedConnection,
): string {
  const saved = connection.key?.fields ?? {};
  const fields = (change.after?.fields ?? []).map(
    (field) => ` --field ${field}=${saved[field]?.project ?? "<secret name>"}`,
  );
  return `scarn connections set-key ${change.connectorId} --method ${change.method}${fields.join("")}`;
}

async function findTarget(
  api: ConnectionsApi,
  projectId: string,
  name: string,
): Promise<{
  connection: ManagedConnection;
  connector: ProjectConnector | undefined;
}> {
  const [connections, connectors] = await Promise.all([
    api.list(projectId),
    api.listConnectors(projectId),
  ]);
  const connector = connectors.find(
    (each) =>
      each.source === "project" &&
      (each.id === name || each.connection?.name === name),
  );
  const connectionId = connector?.connection?.id;
  const connection = connections.find((each) =>
    connectionId === undefined ? each.name === name : each.id === connectionId,
  );
  if (connection !== undefined) return { connection, connector };
  throw new CliError(
    "connection_not_found",
    connector === undefined
      ? `This project has no connection named "${name}". Run \`scarn connections list\` to see its connections.`
      : `${connector.label} has no connection yet. Run \`scarn connections connect ${connector.id}\` to make one.`,
  );
}

/** Resolves `reconnect <name>`; see the module comment. `null` when there's nothing to sign in to. */
export async function resolveReconnectTarget(input: {
  api: ConnectionsApi;
  projectId: string;
  name: string;
  reporter: BaseReporter;
}): Promise<LoopbackSignInTarget | null> {
  const { api, projectId, reporter } = input;
  const { connection } = await findTarget(api, projectId, input.name);
  const reconnect: LoopbackSignInTarget = {
    kind: "reconnect",
    connectionId: connection.id,
    suppliedRedirectUri: connection.suppliedClient?.redirectUri ?? null,
  };
  if (
    connection.state !== "reconnect_required" ||
    connection.reasonCode !== "connector_definition_changed"
  ) {
    return reconnect;
  }
  const change = await api.definitionChange({
    projectId,
    connectionId: connection.id,
  });
  reporter.info(definitionChangeLines(change).join("\n"));
  if (change.after === null || change.orphaned) return null;
  if (change.signIn === "key") {
    reporter.info(
      `Approve it by saving the key connection again on the new definition:\n  ${setKeyCommand(change, connection)}`,
    );
    return null;
  }
  return {
    ...reconnect,
    suppliedRedirectUri: change.after.client?.redirectUri ?? null,
  };
}
