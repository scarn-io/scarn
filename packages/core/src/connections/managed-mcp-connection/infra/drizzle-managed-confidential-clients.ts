import { eq } from "drizzle-orm";
import { getDb } from "@scarn/core/lib/db";
import { managedOAuthConfidentialClients } from "@scarn/core/lib/db/schema";
import type { SecretCipher } from "@scarn/core/secrets/secret/application/secret-cipher";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import {
  ManagedConfidentialClientCredentials,
  type ManagedConfidentialClients,
} from "../application/managed-confidential-clients";
import { managedConfidentialClientSecretAad } from "../domain/managed-grant-aad";

/** {@link ManagedConfidentialClients} in `managed_oauth_confidential_clients`. */
export class DrizzleManagedConfidentialClients implements ManagedConfidentialClients {
  constructor(
    private readonly deps: {
      secretCipher: SecretCipher;
      timeProvider: TimeProvider;
    },
  ) {}

  async clientIdFor(connectorId: string): Promise<string | null> {
    const [row] = await getDb()
      .select({ clientId: managedOAuthConfidentialClients.clientId })
      .from(managedOAuthConfidentialClients)
      .where(eq(managedOAuthConfidentialClients.connectorId, connectorId));
    return row?.clientId ?? null;
  }

  async credentialsFor(
    connectorId: string,
  ): Promise<ManagedConfidentialClientCredentials | null> {
    const [row] = await getDb()
      .select()
      .from(managedOAuthConfidentialClients)
      .where(eq(managedOAuthConfidentialClients.connectorId, connectorId));
    if (row === undefined) return null;
    const secret = this.deps.secretCipher.decrypt(
      {
        ciphertext: Buffer.from(row.secretCiphertext),
        iv: Buffer.from(row.secretIv),
        authTag: Buffer.from(row.secretAuthTag),
        keyVersion: row.secretKeyVersion,
      },
      managedConfidentialClientSecretAad({
        connectorId,
        clientId: row.clientId,
      }),
    );
    return new ManagedConfidentialClientCredentials(row.clientId, secret);
  }

  async save(
    connectorId: string,
    clientId: string,
    clientSecret: string,
  ): Promise<void> {
    const encrypted = this.deps.secretCipher.encrypt(
      clientSecret,
      managedConfidentialClientSecretAad({ connectorId, clientId }),
    );
    const values = {
      clientId,
      secretCiphertext: encrypted.ciphertext,
      secretIv: encrypted.iv,
      secretAuthTag: encrypted.authTag,
      secretKeyVersion: encrypted.keyVersion,
      updatedAt: this.deps.timeProvider.now(),
    };
    await getDb()
      .insert(managedOAuthConfidentialClients)
      .values({ connectorId, ...values })
      .onConflictDoUpdate({
        target: managedOAuthConfidentialClients.connectorId,
        set: values,
      });
  }

  async remove(connectorId: string): Promise<boolean> {
    const removed = await getDb()
      .delete(managedOAuthConfidentialClients)
      .where(eq(managedOAuthConfidentialClients.connectorId, connectorId))
      .returning({ connectorId: managedOAuthConfidentialClients.connectorId });
    return removed.length > 0;
  }
}
