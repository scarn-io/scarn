import { connectorById } from "@scarn/sdk/connectors";
import { InvariantViolationError } from "@scarn/core/lib/errors";
import type { ManagedOAuthClientRegistry } from "../application/managed-oauth-client-registry";
import {
  managedConfidentialClientNotConfigured,
  type ManagedConfidentialClients,
} from "../application/managed-confidential-clients";
import type { ManagedMcpConnectionServer } from "../domain/managed-connection-server";
import type {
  ManagedOAuthClientIdentity,
  ManagedOAuthServerMetadata,
} from "../application/oauth-provider";
import { cimdClientIdentity } from "./cimd-client-registry";

/**
 * The registry for servers signed in to with a confidential client Scarn's
 * operator set for the connector (plan decision 12). The client ID is the
 * operator's; the redirect is Scarn's OAuth callback, or the CLI's loopback
 * redirect, both of which the operator registers with the provider. Nothing
 * is registered or decrypted here; the secret is read only when a token
 * request is sent. A connector with no client set is
 * `MANAGED_CONNECTION_CLIENT_NOT_CONFIGURED`. A rejected client can't be
 * replaced by Scarn, so `markStale` does nothing.
 */
export class ConfidentialClientRegistry implements ManagedOAuthClientRegistry {
  constructor(
    private readonly options: {
      apiBaseUrl: string | null;
      confidentialClients: ManagedConfidentialClients;
    },
  ) {}

  async resolve(
    server: ManagedMcpConnectionServer,
    _metadata: ManagedOAuthServerMetadata,
    loopbackRedirectUri: string | null,
  ): Promise<ManagedOAuthClientIdentity> {
    if (server.clientRegistration !== "confidential") {
      throw new InvariantViolationError(
        `${server.resource} doesn't use a confidential client`,
      );
    }
    const connectorId = server.confidentialConnector;
    const clientId =
      await this.options.confidentialClients.clientIdFor(connectorId);
    if (clientId === null) {
      throw managedConfidentialClientNotConfigured(
        connectorById(connectorId)?.label ?? connectorId,
      );
    }
    return {
      clientId,
      redirectUri:
        loopbackRedirectUri ??
        cimdClientIdentity(this.options.apiBaseUrl).redirectUri,
    };
  }

  markStale(): Promise<void> {
    return Promise.resolve();
  }
}
