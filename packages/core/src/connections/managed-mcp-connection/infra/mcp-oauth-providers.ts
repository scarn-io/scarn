import type { TimeProvider } from "@scarn/core/lib/time-provider";
import {
  httpOAuthSettingsKey,
  managedOptionChoicesKey,
  type ManagedOAuthProviderTarget,
  type ManagedOAuthProviders,
} from "../application/managed-oauth-providers";
import type { ManagedConnectionPresets } from "../application/managed-connection-preset";
import type { ManagedOAuthProvider } from "../application/oauth-provider";
import type { ManagedConfidentialClients } from "../application/managed-confidential-clients";
import type { ManagedKeySecrets } from "../application/managed-key-secrets";
import { managedConnectionDiscoveryKey } from "../contracts/managed-connection-discovery";
import {
  isHttpConnectionServer,
  type ManagedOAuthServer,
} from "../domain/managed-connection-server";
import type { ManagedConnectionGuards } from "./managed-connection-guards";
import { McpOAuthProvider } from "./mcp-oauth-provider";

export type McpOAuthProvidersOptions = {
  timeProvider: TimeProvider;
  /** Where each connection's outbound guard comes from. */
  guards: ManagedConnectionGuards;
  /** The catalog a connection's preset key is looked up in. */
  presets: ManagedConnectionPresets;
  /** Where a confidential server's client secret is read from. */
  confidentialClients: ManagedConfidentialClients;
  /** Where an HTTP connection's client secret (a project secret) is read from. */
  keySecrets?: ManagedKeySecrets;
};

const providerKeyOf = (server: ManagedOAuthServer): string[] =>
  isHttpConnectionServer(server)
    ? ["http", server.resource, httpOAuthSettingsKey(server.definition.oauth)]
    : [
        server.resource,
        server.issuerOrigin,
        server.clientRegistration,
        managedConnectionDiscoveryKey(server.discovery),
      ];

/**
 * Builds one `McpOAuthProvider` per connection server, each with that
 * server's guard from {@link ManagedConnectionGuards} (for an HTTP
 * connection, a guard reaching only its OAuth endpoints), and caches it so
 * discovery is shared by connections to the same server. An unknown preset
 * key gets the generic behaviour.
 */
export class McpOAuthProviders implements ManagedOAuthProviders {
  private readonly options: McpOAuthProvidersOptions;
  private readonly providers = new Map<string, ManagedOAuthProvider>();

  constructor(options: McpOAuthProvidersOptions) {
    this.options = options;
  }

  for({
    server,
    preset,
    optionChoices,
  }: ManagedOAuthProviderTarget): ManagedOAuthProvider {
    const key = [
      ...providerKeyOf(server),
      preset ?? "",
      managedOptionChoicesKey(optionChoices),
    ].join("|");
    const cached = this.providers.get(key);
    if (cached) {
      return cached;
    }
    const provider = new McpOAuthProvider({
      guardedFetch: this.options.guards.for(
        isHttpConnectionServer(server)
          ? {
              kind: "oauth_endpoints",
              endpoints: [
                server.definition.oauth.authorizationUrl,
                server.definition.oauth.tokenUrl,
                ...(server.definition.oauth.revocationUrl === undefined
                  ? []
                  : [server.definition.oauth.revocationUrl]),
              ],
            }
          : server,
      ),
      timeProvider: this.options.timeProvider,
      confidentialClients: this.options.confidentialClients,
      keySecrets: this.options.keySecrets,
      server,
      preset:
        preset === null
          ? null
          : this.options.presets.get(preset, optionChoices ?? {}),
    });
    this.providers.set(key, provider);
    return provider;
  }
}
