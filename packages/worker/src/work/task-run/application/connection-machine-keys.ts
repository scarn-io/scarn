/**
 * The machine keys a connection-auth server can use (plan decision 18): the
 * ones its connector compiled onto the entry (`machineKeys`), or, for a row
 * pushed before those existed, the catalog connector's of the same id. Only
 * keys whose URL template reaches the entry's URL count. Names and
 * templates only, never values.
 */
import {
  compileMachineKeys,
  connectorById,
  machineKeyMethod,
  machineKeyUrls,
} from "@scarn/sdk/connectors";
import { normalizeMcpResourceUrl } from "@scarn/shared-core/connections";
import type { McpMachineKey } from "@scarn/shared-core/steps";

export type ConnectionMachineKeySource = {
  connection: string;
  url: string;
  machineKeys?: readonly McpMachineKey[] | undefined;
};

function catalogMachineKeys(connection: string): McpMachineKey[] {
  const connector = connectorById(connection);
  return connector === undefined ? [] : (compileMachineKeys(connector) ?? []);
}

/** The machine keys `source` may use, in `auth` order. */
export function connectionMachineKeys(
  source: ConnectionMachineKeySource,
): McpMachineKey[] {
  const resource = normalizeMcpResourceUrl(source.url);
  if (resource === null) return [];
  const keys = source.machineKeys ?? catalogMachineKeys(source.connection);
  return keys.filter((key) =>
    machineKeyUrls(key).some(
      (url) => normalizeMcpResourceUrl(url) === resource,
    ),
  );
}

/** The first of `source`'s machine keys whose every field variable `env` sets. */
export function availableMachineKey(
  source: ConnectionMachineKeySource,
  env: Readonly<Record<string, string | undefined>>,
): McpMachineKey | undefined {
  return machineKeyMethod(connectionMachineKeys(source), env);
}

/** How to set up a machine key, e.g. `set DD_ACCESS_TOKEN, or DD_API_KEY and DD_APPLICATION_KEY, in .scarn/.env`. */
export function describeMachineKeyFix(
  keys: readonly McpMachineKey[],
): string | null {
  if (keys.length === 0) return null;
  const sets = keys.map((key) => Object.values(key.envNames).join(" and "));
  return `set ${sets.join(", or ")} in .scarn/.env`;
}

/** Both fixes for a connection-auth server with no credentials, or the connection's alone. */
export function describeCredentialFixes(
  source: ConnectionMachineKeySource,
  connect: "connect" | "reconnect" = "connect",
): string {
  const connection = `${connect} "${source.connection}" in Settings → Connections`;
  const machineKey = describeMachineKeyFix(connectionMachineKeys(source));
  return machineKey === null ? connection : `${machineKey}, or ${connection}`;
}
