/**
 * Operator CLI for the confidential OAuth clients managed connections sign
 * in with (plan decision 12 of `docs/plans/connectors-and-connections.md`).
 *
 *   bun run managed-oauth-client set <connector> <client-id>   # secret on stdin
 *   bun run managed-oauth-client remove <connector>
 *   bun run managed-oauth-client show <connector>
 *
 * The client is stored under the connector's client key: `github-mcp` (or
 * its old id `github`) uses GitHub's, `github`.
 *
 * The secret is read from stdin, so it stays out of shell history and the
 * process list, and is stored encrypted with `SECRETS_ENCRYPTION_KEY`. It is
 * never printed.
 *
 * `github` needs no step here when `GITHUB_APP_CLIENT_ID` and
 * `GITHUB_APP_CLIENT_SECRET` are set: it falls back to the GitHub App. A
 * client set here overrides that, and `remove` goes back to it; `show`
 * reports the client in use.
 */
import { DefaultAppContext } from "@scarn/core/lib/di";
import { closeDb } from "@scarn/core/lib/db";
import { confidentialClientKey } from "@scarn/core/connections/managed-mcp-connection/application/managed-connection-preset";
import {
  currentPresetKey,
  resolveManagedConnectionPreset,
} from "@scarn/core/connections/managed-mcp-connection/infra/managed-connection-presets";
import { loadSecretCipherFromEnv } from "@scarn/core/secrets/secret/infra/load-secret-cipher-from-env";

const USAGE =
  "usage: managed-oauth-client set <connector> <client-id> (secret on stdin) | remove <connector> | show <connector>";

const fail = (message: string): never => {
  console.error(`[managed-oauth-client] ${message}`);
  process.exit(1);
};

const readSecret = async (): Promise<string> => {
  if (process.stdin.isTTY) {
    fail(
      "pipe the client secret on stdin, e.g. `pbpaste | bun run managed-oauth-client set github <client-id>`",
    );
  }
  return (await Bun.stdin.text()).trim();
};

const requireConfidentialConnector = (connector: string | undefined) => {
  if (!connector) return fail(USAGE);
  const id = currentPresetKey(connector);
  const resolved = resolveManagedConnectionPreset(id);
  if (
    resolved.status !== "ok" ||
    resolved.preset.clientRegistration !== "confidential"
  ) {
    return fail(
      `${connector} doesn't sign in with a confidential client Scarn can use`,
    );
  }
  return confidentialClientKey(id, resolved.preset);
};

const [command, connectorArg, clientId] = process.argv.slice(2);
const clients = DefaultAppContext.managedConfidentialClients;

switch (command) {
  case "set": {
    const connector = requireConfidentialConnector(connectorArg);
    const id = clientId?.trim() ?? fail(USAGE);
    if (id === "") fail(USAGE);
    loadSecretCipherFromEnv();
    const secret = await readSecret();
    if (secret === "") fail("the client secret is empty");
    await clients.save(connector, id, secret);
    console.warn(`[managed-oauth-client] set ${connector}'s client ${id}`);
    break;
  }
  case "remove": {
    const connector = requireConfidentialConnector(connectorArg);
    const removed = await clients.remove(connector);
    console.warn(
      `[managed-oauth-client] ${removed ? "removed" : "no client set for"} ${connector}`,
    );
    break;
  }
  case "show": {
    const connector = requireConfidentialConnector(connectorArg);
    const id = await clients.clientIdFor(connector);
    console.warn(
      `[managed-oauth-client] ${connector}: ${id === null ? "not set" : `client ${id}`}`,
    );
    break;
  }
  default:
    fail(USAGE);
}
await closeDb();
