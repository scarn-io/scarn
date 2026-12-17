import {
  ManagedConfidentialClientCredentials,
  type ManagedConfidentialClients,
} from "@scarn/core/connections/managed-mcp-connection/application/managed-confidential-clients";

/** {@link ManagedConfidentialClients} in memory, for tests that don't touch the table. */
export class InMemoryConfidentialClients implements ManagedConfidentialClients {
  private readonly clients = new Map<
    string,
    { clientId: string; clientSecret: string }
  >();

  constructor(
    initial: Record<string, { clientId: string; clientSecret: string }> = {},
  ) {
    for (const [connectorId, client] of Object.entries(initial)) {
      this.clients.set(connectorId, client);
    }
  }

  clientIdFor(connectorId: string): Promise<string | null> {
    return Promise.resolve(this.clients.get(connectorId)?.clientId ?? null);
  }

  credentialsFor(
    connectorId: string,
  ): Promise<ManagedConfidentialClientCredentials | null> {
    const client = this.clients.get(connectorId);
    return Promise.resolve(
      client === undefined
        ? null
        : new ManagedConfidentialClientCredentials(
            client.clientId,
            client.clientSecret,
          ),
    );
  }

  save(
    connectorId: string,
    clientId: string,
    clientSecret: string,
  ): Promise<void> {
    this.clients.set(connectorId, { clientId, clientSecret });
    return Promise.resolve();
  }

  remove(connectorId: string): Promise<boolean> {
    return Promise.resolve(this.clients.delete(connectorId));
  }
}

/** No connector has a confidential client set. */
export const NO_CONFIDENTIAL_CLIENTS: ManagedConfidentialClients =
  new InMemoryConfidentialClients();
