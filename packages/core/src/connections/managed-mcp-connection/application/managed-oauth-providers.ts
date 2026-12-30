import { managedConnectionDiscoveryKey } from "../contracts/managed-connection-discovery";
import {
  isHttpConnectionServer,
  oauthServerOf,
  type ManagedConnectionServer,
  type ManagedOAuthServer,
} from "../domain/managed-connection-server";
import { type ManagedConnectionOptionChoices } from "../contracts/managed-connection-terms";
import type { HttpConnectionOAuth } from "../contracts/http-connection-definition";
import type { ManagedOAuthProvider } from "./oauth-provider";

/** What a provider is built from: a connection's stored server, preset key and option choices. */
export type ManagedOAuthProviderTarget = {
  server: ManagedOAuthServer;
  preset: string | null;
  optionChoices?: ManagedConnectionOptionChoices | undefined;
};

/**
 * The OAuth target of a connection or definition: an MCP server, or an HTTP
 * connection with OAuth settings. A key HTTP connection here is a bug.
 */
export const managedOAuthTargetOf = (connection: {
  server: ManagedConnectionServer;
  preset: string | null;
  optionChoices?: ManagedConnectionOptionChoices | undefined;
}): ManagedOAuthProviderTarget => ({
  server: oauthServerOf(connection.server),
  preset: connection.preset,
  optionChoices: connection.optionChoices,
});

/** A stable key for option choices, the same for any key order; `""` for none. */
export const managedOptionChoicesKey = (
  choices: ManagedConnectionOptionChoices | undefined,
): string => {
  const entries = Object.entries(choices ?? {}).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  return entries.length === 0 ? "" : JSON.stringify(entries);
};

/** A stable key for an HTTP connection's OAuth settings, the same for any key order. */
export const httpOAuthSettingsKey = (oauth: HttpConnectionOAuth): string =>
  JSON.stringify([
    oauth.authorizationUrl,
    oauth.tokenUrl,
    oauth.revocationUrl ?? null,
    oauth.scopes,
    managedOptionChoicesKey(oauth.authorizeParams),
    oauth.client.clientId,
    oauth.client.clientSecret.project,
  ]);

/**
 * Hands out the OAuth provider for one connection's server. Each provider
 * reaches only that server's MCP origin and issuer origin, or an HTTP
 * connection's authorization, token and revocation origins.
 */
export interface ManagedOAuthProviders {
  for(connection: ManagedOAuthProviderTarget): ManagedOAuthProvider;
}

const clientRegistrationOf = (server: ManagedOAuthServer): string =>
  isHttpConnectionServer(server)
    ? `http ${httpOAuthSettingsKey(server.definition.oauth)}`
    : server.clientRegistration;

const suppliedClientOf = (server: ManagedOAuthServer): string =>
  !isHttpConnectionServer(server) && server.clientRegistration === "supplied"
    ? `${server.suppliedClientId} ${server.suppliedRedirectUri}`
    : "";

const scopesOf = (server: ManagedOAuthServer): string =>
  isHttpConnectionServer(server) || server.scopes === undefined
    ? ""
    : JSON.stringify(server.scopes);

const issuerOriginOf = (server: ManagedOAuthServer): string =>
  isHttpConnectionServer(server) ? "" : server.issuerOrigin;

const discoveryKeyOf = (server: ManagedOAuthServer): string =>
  isHttpConnectionServer(server)
    ? ""
    : managedConnectionDiscoveryKey(server.discovery);

/**
 * Whether two connections would get the same provider and client, and sign
 * in asking for the same scopes.
 */
export const sameManagedConnectionTarget = (
  a: ManagedOAuthProviderTarget,
  b: ManagedOAuthProviderTarget,
): boolean =>
  a.preset === b.preset &&
  managedOptionChoicesKey(a.optionChoices) ===
    managedOptionChoicesKey(b.optionChoices) &&
  scopesOf(a.server) === scopesOf(b.server) &&
  a.server.resource === b.server.resource &&
  issuerOriginOf(a.server) === issuerOriginOf(b.server) &&
  clientRegistrationOf(a.server) === clientRegistrationOf(b.server) &&
  discoveryKeyOf(a.server) === discoveryKeyOf(b.server) &&
  suppliedClientOf(a.server) === suppliedClientOf(b.server);
