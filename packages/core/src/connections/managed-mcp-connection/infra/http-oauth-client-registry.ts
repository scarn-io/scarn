import { InvariantViolationError } from "@scarn/core/lib/errors";
import type { ManagedOAuthClientRegistry } from "../application/managed-oauth-client-registry";
import {
  isOAuthHttpConnectionServer,
  type ManagedOAuthServer,
} from "../domain/managed-connection-server";
import type {
  ManagedOAuthClientIdentity,
  ManagedOAuthServerMetadata,
} from "../application/oauth-provider";
import { cimdClientIdentity } from "./cimd-client-registry";

/**
 * The registry for HTTP connections that sign in with OAuth: the client ID
 * is the one saved in the connection's OAuth settings, and the redirect is
 * Scarn's OAuth callback (or the CLI's loopback redirect), which the user
 * registers with the provider. Nothing is registered, so `markStale` does
 * nothing.
 */
export class HttpOAuthClientRegistry implements ManagedOAuthClientRegistry {
  constructor(private readonly apiBaseUrl: string | null) {}

  resolve(
    server: ManagedOAuthServer,
    _metadata: ManagedOAuthServerMetadata,
    loopbackRedirectUri: string | null,
  ): Promise<ManagedOAuthClientIdentity> {
    if (!isOAuthHttpConnectionServer(server)) {
      throw new InvariantViolationError(
        `${server.resource} isn't an HTTP connection with OAuth settings`,
      );
    }
    return Promise.resolve({
      clientId: server.definition.oauth.client.clientId,
      redirectUri:
        loopbackRedirectUri ?? cimdClientIdentity(this.apiBaseUrl).redirectUri,
    });
  }

  markStale(): Promise<void> {
    return Promise.resolve();
  }
}
