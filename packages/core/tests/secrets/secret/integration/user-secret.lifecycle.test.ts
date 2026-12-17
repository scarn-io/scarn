import { beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { secrets } from "@/lib/db/schema";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { resolveUserSecretValue } from "@/secrets/secret/application/resolve-user-secret-value";
import { concurrentTest, unwrapAsync } from "tests/utils";
import {
  createSecretsTestApp,
  createSecretsTestUser,
  jiraApiKeyInput,
  userSecretInput,
} from "./secret-test-support";

describe("/me/secrets with user secrets", () => {
  const { apiClient, appContext } = createSecretsTestApp();
  let headers: { authorization: string };
  let userId: UuidV7;

  beforeAll(async () => {
    const user = await createSecretsTestUser();
    headers = user.authHeaders;
    userId = parseUuidV7(user.userId);
  });

  const resolveDeps = () => ({
    secretRepo: appContext.secretRepo,
    secretCipher: appContext.secretCipher,
    timeProvider: appContext.timeProvider,
  });

  test("creates a user secret without ever returning its value", async () => {
    const { data, error, status } = await apiClient.api.me.secrets.post(
      userSecretInput({ name: "  DATADOG_API_KEY ", value: "dd-SECRET-wxyz" }),
      { headers },
    );

    expect(error).toBeNull();
    expect(status).toBe(201);
    expect(JSON.stringify(data)).not.toContain("dd-SECRET");
    if (!data) throw new Error("expected a created secret");
    const { id, createdAt, updatedAt, ...stable } = data;
    expect(typeof id).toBe("string");
    expect(updatedAt).toBe(createdAt);
    expect(stable).toMatchInlineSnapshot(`
      {
        "expiresAt": null,
        "kind": "user_secret",
        "lastFour": "wxyz",
        "lastUsedAt": null,
        "name": "DATADOG_API_KEY",
        "status": "active",
      }
    `);
  });

  concurrentTest(
    "lists user secrets beside the fixed kinds and filters by kind",
    async () => {
      const user = await createSecretsTestUser();
      const own = { headers: user.authHeaders };
      const jira = await unwrapAsync(
        apiClient.api.me.secrets.post(jiraApiKeyInput(), own),
      );
      const mine = await unwrapAsync(
        apiClient.api.me.secrets.post(userSecretInput(), own),
      );

      const all = await unwrapAsync(apiClient.api.me.secrets.get(own));
      const onlyUser = await unwrapAsync(
        apiClient.api.me.secrets.get({
          ...own,
          query: { kind: "user_secret" },
        }),
      );

      expect(all.map((s) => s.id).sort()).toEqual([jira.id, mine.id].sort());
      expect(onlyUser.map((s) => s.id)).toEqual([mine.id]);
      expect(JSON.stringify(all)).not.toContain("user-secret-");
    },
  );

  concurrentTest("rejects a name that isn't UPPER_SNAKE_CASE", async () => {
    const { error } = await apiClient.api.me.secrets.post(
      userSecretInput({ name: "datadog key" }),
      { headers },
    );

    expect(error?.status).toBe(422);
    expect(error?.value).toMatchObject({ code: "SECRET_NAME_INVALID" });
  });

  concurrentTest("rejects an empty value with 422", async () => {
    const { error } = await apiClient.api.me.secrets.post(
      userSecretInput({ value: "   " }),
      { headers },
    );

    expect(error?.status).toBe(422);
  });

  concurrentTest(
    "keeps names unique per user among user secrets, not across users or kinds",
    async () => {
      const name = userSecretInput().name;
      await unwrapAsync(
        apiClient.api.me.secrets.post(userSecretInput({ name }), { headers }),
      );

      const duplicate = await apiClient.api.me.secrets.post(
        userSecretInput({ name }),
        { headers },
      );
      const other = await createSecretsTestUser();
      const otherUsers = await apiClient.api.me.secrets.post(
        userSecretInput({ name }),
        { headers: other.authHeaders },
      );
      const otherKind = await apiClient.api.me.secrets.post(
        jiraApiKeyInput({ name }),
        { headers },
      );

      expect(duplicate.error?.status).toBe(409);
      expect(duplicate.error?.value).toMatchObject({
        code: "SECRET_NAME_TAKEN",
        detail: "You already have a secret with that name.",
      });
      expect(otherUsers.status).toBe(201);
      expect(otherKind.status).toBe(201);
    },
  );

  concurrentTest("renames a user secret under the same name rule", async () => {
    const secret = await unwrapAsync(
      apiClient.api.me.secrets.post(userSecretInput(), { headers }),
    );
    const client = apiClient.api.me.secrets({
      secretId: parseUuidV7(secret.id),
    });
    const newName = userSecretInput().name;

    const renamed = await unwrapAsync(
      client.patch({ name: newName }, { headers }),
    );
    const invalid = await client.patch({ name: "lower" }, { headers });

    expect(renamed).toMatchObject({ kind: "user_secret", name: newName });
    expect(invalid.error?.status).toBe(422);
    expect(invalid.error?.value).toMatchObject({
      code: "SECRET_NAME_INVALID",
    });
  });

  concurrentTest(
    "another user can neither rename nor delete it, and it stays in place",
    async () => {
      const secret = await unwrapAsync(
        apiClient.api.me.secrets.post(userSecretInput(), { headers }),
      );
      const other = await createSecretsTestUser();
      const client = apiClient.api.me.secrets({
        secretId: parseUuidV7(secret.id),
      });

      const rename = await client.patch(
        { name: "STOLEN" },
        { headers: other.authHeaders },
      );
      const remove = await client.delete(undefined, {
        headers: other.authHeaders,
      });
      const otherList = await unwrapAsync(
        apiClient.api.me.secrets.get({ headers: other.authHeaders }),
      );
      const ownerList = await unwrapAsync(
        apiClient.api.me.secrets.get({ headers }),
      );

      expect(rename.error?.status).toBe(404);
      expect(remove.error?.status).toBe(404);
      expect(otherList.map((s) => s.id)).not.toContain(secret.id);
      expect(ownerList.find((s) => s.id === secret.id)?.name).toBe(secret.name);
    },
  );

  concurrentTest("deletes a user secret", async () => {
    const secret = await unwrapAsync(
      apiClient.api.me.secrets.post(userSecretInput(), { headers }),
    );
    const client = apiClient.api.me.secrets({
      secretId: parseUuidV7(secret.id),
    });

    await unwrapAsync(client.delete(undefined, { headers }));
    const list = await unwrapAsync(apiClient.api.me.secrets.get({ headers }));

    expect(list.map((s) => s.id)).not.toContain(secret.id);
    expect(
      await resolveUserSecretValue(
        { userId, secretId: parseUuidV7(secret.id) },
        resolveDeps(),
      ),
    ).toBeNull();
  });

  concurrentTest("stores the value encrypted, not as plain text", async () => {
    const value = `plaintext-marker-${crypto.randomUUID()}`;
    const created = await unwrapAsync(
      apiClient.api.me.secrets.post(userSecretInput({ value }), { headers }),
    );

    const [row] = await getDb()
      .select()
      .from(secrets)
      .where(eq(secrets.id, created.id));

    expect(row?.kind).toBe("user_secret");
    expect(row?.ownerUserId).toBe(userId);
    expect(
      Buffer.from(row?.ciphertext ?? []).includes(Buffer.from(value, "utf8")),
    ).toBe(false);
    expect(JSON.stringify(row?.metadataJson)).not.toContain(value);
  });

  describe("resolveUserSecretValue", () => {
    concurrentTest(
      "decrypts the owner's user secret and marks it used",
      async () => {
        const value = `resolve-me-${crypto.randomUUID()}`;
        const created = await unwrapAsync(
          apiClient.api.me.secrets.post(userSecretInput({ value }), {
            headers,
          }),
        );
        const secretId = parseUuidV7(created.id);

        const resolved = await resolveUserSecretValue(
          { userId, secretId },
          resolveDeps(),
        );
        const listed = await unwrapAsync(
          apiClient.api.me.secrets.get({ headers }),
        );

        expect(resolved).toEqual({ secretId, name: created.name, value });
        expect(listed.find((s) => s.id === created.id)?.lastUsedAt).toBe(
          appContext.timeProvider.now().toISOString(),
        );
      },
    );

    concurrentTest(
      "returns null for another user's secret or a fixed-kind credential",
      async () => {
        const created = await unwrapAsync(
          apiClient.api.me.secrets.post(userSecretInput(), { headers }),
        );
        const jira = await unwrapAsync(
          apiClient.api.me.secrets.post(jiraApiKeyInput(), { headers }),
        );
        const other = await createSecretsTestUser();

        expect(
          await resolveUserSecretValue(
            {
              userId: parseUuidV7(other.userId),
              secretId: parseUuidV7(created.id),
            },
            resolveDeps(),
          ),
        ).toBeNull();
        expect(
          await resolveUserSecretValue(
            { userId, secretId: parseUuidV7(jira.id) },
            resolveDeps(),
          ),
        ).toBeNull();
      },
    );

    concurrentTest(
      "fails to decrypt a ciphertext moved onto another user's row (AAD binds the owner)",
      async () => {
        const created = await unwrapAsync(
          apiClient.api.me.secrets.post(userSecretInput(), { headers }),
        );
        const other = await createSecretsTestUser();
        const otherUserId = parseUuidV7(other.userId);

        await getDb()
          .update(secrets)
          .set({ ownerUserId: otherUserId })
          .where(eq(secrets.id, created.id));

        let thrown: unknown = null;
        try {
          await resolveUserSecretValue(
            { userId: otherUserId, secretId: parseUuidV7(created.id) },
            resolveDeps(),
          );
        } catch (error) {
          thrown = error;
        }
        expect(thrown).not.toBeNull();
      },
    );
  });
});
