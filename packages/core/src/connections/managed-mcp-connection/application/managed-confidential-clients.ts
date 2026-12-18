import { CoreError } from "@scarn/core/lib/errors";

/**
 * A confidential client's credentials (plan decision 12). `clientSecret` is
 * plaintext only in memory, on its way to the pinned token endpoint; it is
 * never logged, returned or put in an error. `toJSON` and `toString` keep it
 * out of anything that serialises the object by accident.
 */
export class ManagedConfidentialClientCredentials {
  readonly clientId: string;
  readonly #clientSecret: string;

  constructor(clientId: string, clientSecret: string) {
    this.clientId = clientId;
    this.#clientSecret = clientSecret;
  }

  /** The secret, for the token request only. */
  revealSecret(): string {
    return this.#clientSecret;
  }

  toJSON(): { clientId: string } {
    return { clientId: this.clientId };
  }

  toString(): string {
    return `ManagedConfidentialClientCredentials(${this.clientId})`;
  }
}

/**
 * The confidential OAuth clients Scarn's operator set, one per connector id
 * (`github`). A saved client's secret is stored encrypted with the
 * `SecretCipher`. Set and removed only by the operator (`bun run
 * managed-oauth-client` in `apps/api`), never through a route. A connector
 * with no saved client may fall back to one from the server's environment
 * (`EnvDefaultConfidentialClients`): `github` uses the GitHub App's.
 */
export interface ManagedConfidentialClients {
  /** The connector's client ID, or null when the operator hasn't set one. Never decrypts. */
  clientIdFor(connectorId: string): Promise<string | null>;
  /** The connector's client ID and decrypted secret, or null when not set. */
  credentialsFor(
    connectorId: string,
  ): Promise<ManagedConfidentialClientCredentials | null>;
  /** Sets (or replaces) the connector's client. */
  save(
    connectorId: string,
    clientId: string,
    clientSecret: string,
  ): Promise<void>;
  /** Removes the connector's client; false when there was none. */
  remove(connectorId: string): Promise<boolean>;
}

/** The connector needs a confidential client and the operator hasn't set one. */
export const managedConfidentialClientNotConfigured = (label: string) =>
  new CoreError({
    code: "MANAGED_CONNECTION_CLIENT_NOT_CONFIGURED",
    message: `${label} sign-in isn't set up on this Scarn server: its operator hasn't configured an OAuth client for it`,
    status: 409,
    meta: { reasonCode: "client_not_configured" },
  });
