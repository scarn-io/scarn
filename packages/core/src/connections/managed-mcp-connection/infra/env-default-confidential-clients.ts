import {
  ManagedConfidentialClientCredentials,
  type ManagedConfidentialClients,
} from "../application/managed-confidential-clients";

export type DefaultConfidentialClient = {
  clientId: string;
  clientSecret: string;
};

const trimmed = (value: string | undefined): string | null => {
  const result = value?.trim();
  return result ? result : null;
};

/**
 * The confidential clients the server's environment already provides, keyed
 * by connector id. `github` signs in with the GitHub App social login uses
 * (`GITHUB_APP_CLIENT_ID` and `GITHUB_APP_CLIENT_SECRET`), so an operator who
 * set those needs no extra step.
 */
export const defaultConfidentialClientsFromEnv = (
  env: Record<string, string | undefined>,
): Record<string, DefaultConfidentialClient> => {
  const clientId = trimmed(env["GITHUB_APP_CLIENT_ID"]);
  const clientSecret = trimmed(env["GITHUB_APP_CLIENT_SECRET"]);
  return clientId && clientSecret ? { github: { clientId, clientSecret } } : {};
};

/**
 * {@link ManagedConfidentialClients} that falls back to the environment's
 * clients: a client the operator saved (`bun run managed-oauth-client set`)
 * wins, otherwise the connector uses its default. Saving and removing touch
 * only the saved clients.
 */
export class EnvDefaultConfidentialClients implements ManagedConfidentialClients {
  constructor(
    private readonly saved: ManagedConfidentialClients,
    private readonly defaults: Readonly<
      Record<string, DefaultConfidentialClient>
    >,
  ) {}

  async clientIdFor(connectorId: string): Promise<string | null> {
    return (
      (await this.saved.clientIdFor(connectorId)) ??
      this.defaultFor(connectorId)?.clientId ??
      null
    );
  }

  async credentialsFor(
    connectorId: string,
  ): Promise<ManagedConfidentialClientCredentials | null> {
    const saved = await this.saved.credentialsFor(connectorId);
    if (saved !== null) return saved;
    const fallback = this.defaultFor(connectorId);
    return fallback === undefined
      ? null
      : new ManagedConfidentialClientCredentials(
          fallback.clientId,
          fallback.clientSecret,
        );
  }

  save(
    connectorId: string,
    clientId: string,
    clientSecret: string,
  ): Promise<void> {
    return this.saved.save(connectorId, clientId, clientSecret);
  }

  remove(connectorId: string): Promise<boolean> {
    return this.saved.remove(connectorId);
  }

  private defaultFor(
    connectorId: string,
  ): DefaultConfidentialClient | undefined {
    return Object.hasOwn(this.defaults, connectorId)
      ? this.defaults[connectorId]
      : undefined;
  }
}
