import {
  isHttpConnectionServer,
  type ManagedConnectionClientRegistration,
  type ManagedOAuthServer,
} from "../domain/managed-connection-server";
import type { ManagedOAuthClientRegistry } from "../application/managed-oauth-client-registry";
import type {
  ManagedOAuthClientIdentity,
  ManagedOAuthServerMetadata,
} from "../application/oauth-provider";
import { CimdClientRegistry } from "./cimd-client-registry";
import {
  DcrClientRegistry,
  type DcrClientRegistryOptions,
} from "./dcr-client-registry";
import type { ManagedConfidentialClients } from "../application/managed-confidential-clients";
import { ConfidentialClientRegistry } from "./confidential-client-registry";
import { HttpOAuthClientRegistry } from "./http-oauth-client-registry";
import { SuppliedClientRegistry } from "./supplied-client-registry";

type ManagedOAuthClientRegistriesByKind = Record<
  ManagedConnectionClientRegistration | "http",
  ManagedOAuthClientRegistry
>;

/**
 * The one registry the use cases see: resolves through the registry for the
 * server's `clientRegistration` (an HTTP connection's own client for an
 * HTTP server), and marks a client stale in every registry (a client ID one
 * of them didn't issue is left alone by it).
 */
export class ManagedOAuthClientRegistries implements ManagedOAuthClientRegistry {
  private readonly registries: ManagedOAuthClientRegistriesByKind;

  constructor(
    registries: Omit<ManagedOAuthClientRegistriesByKind, "http"> & {
      http?: ManagedOAuthClientRegistry;
    },
  ) {
    this.registries = {
      ...registries,
      http: registries.http ?? new HttpOAuthClientRegistry(null),
    };
  }

  resolve(
    server: ManagedOAuthServer,
    metadata: ManagedOAuthServerMetadata,
    loopbackRedirectUri: string | null,
  ): Promise<ManagedOAuthClientIdentity> {
    const registry = isHttpConnectionServer(server)
      ? this.registries.http
      : this.registries[server.clientRegistration];
    return registry.resolve(server, metadata, loopbackRedirectUri);
  }

  async markStale(issuer: string, clientId: string): Promise<void> {
    for (const registry of Object.values(this.registries)) {
      await registry.markStale(issuer, clientId);
    }
  }
}

/** The registry for every registration method, DCR reaching servers through `guards`. */
export const managedOAuthClientRegistry = (
  options: DcrClientRegistryOptions & {
    confidentialClients: ManagedConfidentialClients;
  },
): ManagedOAuthClientRegistry =>
  new ManagedOAuthClientRegistries({
    cimd: new CimdClientRegistry(options.apiBaseUrl),
    dcr: new DcrClientRegistry(options),
    supplied: new SuppliedClientRegistry(),
    confidential: new ConfidentialClientRegistry({
      apiBaseUrl: options.apiBaseUrl,
      confidentialClients: options.confidentialClients,
    }),
    http: new HttpOAuthClientRegistry(options.apiBaseUrl),
  });
