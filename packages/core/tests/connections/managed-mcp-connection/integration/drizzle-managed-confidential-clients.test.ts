import { describe, expect } from "bun:test";
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import { DrizzleManagedConfidentialClients } from "@/connections/managed-mcp-connection/infra/drizzle-managed-confidential-clients";
import { getDb } from "@/lib/db";
import { managedOAuthConfidentialClients } from "@/lib/db/schema";
import { AesGcmSecretCipher } from "@/secrets/secret/infra/aes-gcm-secret-cipher";
import { concurrentTest } from "tests/utils";

const NOW = new Date("2026-12-15T12:00:00.000Z");
const SECRET = "operator-secret-value";

const clientsWith = (key = randomBytes(32)) =>
  new DrizzleManagedConfidentialClients({
    secretCipher: new AesGcmSecretCipher({
      keys: new Map([[1, key]]),
      currentKeyVersion: 1,
    }),
    timeProvider: { now: () => NOW, nowIso: () => NOW.toISOString() },
  });

/** Unique per test, so concurrent tests never share a row. */
const connectorId = () => `test-connector-${createUuidV7()}`;

describe("DrizzleManagedConfidentialClients", () => {
  concurrentTest("an unset connector has no client", async () => {
    const clients = clientsWith();
    const id = connectorId();

    expect(await clients.clientIdFor(id)).toBeNull();
    expect(await clients.credentialsFor(id)).toBeNull();
    expect(await clients.remove(id)).toBe(false);
  });

  concurrentTest(
    "stores the secret encrypted and decrypts it with the client ID",
    async () => {
      const clients = clientsWith();
      const id = connectorId();

      await clients.save(id, "client-1", SECRET);

      expect(await clients.clientIdFor(id)).toBe("client-1");
      const credentials = await clients.credentialsFor(id);
      expect(credentials?.clientId).toBe("client-1");
      expect(credentials?.revealSecret()).toBe(SECRET);
      const [row] = await getDb()
        .select()
        .from(managedOAuthConfidentialClients)
        .where(eq(managedOAuthConfidentialClients.connectorId, id));
      expect(row?.updatedAt).toEqual(NOW);
      expect(Buffer.from(row?.secretCiphertext ?? []).toString()).not.toContain(
        SECRET,
      );
    },
  );

  concurrentTest("saving again replaces the client and secret", async () => {
    const clients = clientsWith();
    const id = connectorId();

    await clients.save(id, "client-1", SECRET);
    await clients.save(id, "client-2", "second-secret");

    const credentials = await clients.credentialsFor(id);
    expect(credentials?.clientId).toBe("client-2");
    expect(credentials?.revealSecret()).toBe("second-secret");
    expect(await clients.remove(id)).toBe(true);
    expect(await clients.clientIdFor(id)).toBeNull();
  });

  concurrentTest(
    "a secret moved to another connector or client ID doesn't decrypt",
    async () => {
      const clients = clientsWith();
      const from = connectorId();
      const to = connectorId();
      await clients.save(from, "client-1", SECRET);
      const [row] = await getDb()
        .select()
        .from(managedOAuthConfidentialClients)
        .where(eq(managedOAuthConfidentialClients.connectorId, from));
      if (!row) throw new Error("expected the row");
      await getDb()
        .insert(managedOAuthConfidentialClients)
        .values({ ...row, connectorId: to });
      await getDb()
        .update(managedOAuthConfidentialClients)
        .set({ clientId: "client-2" })
        .where(eq(managedOAuthConfidentialClients.connectorId, from));

      for (const id of [from, to]) {
        let error: unknown = null;
        try {
          await clients.credentialsFor(id);
        } catch (thrown) {
          error = thrown;
        }
        expect(error).toBeInstanceOf(Error);
        expect(String(error)).not.toContain(SECRET);
      }
    },
  );
});
