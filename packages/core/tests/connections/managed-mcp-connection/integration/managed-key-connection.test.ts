import { beforeAll, describe, expect, test } from "bun:test";
import { getBetterAuthTrustedOrigins } from "@scarn/identity";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { createSecretsTestClient } from "tests/secrets/secret/integration/secret-test-support";
import {
  addWriteMember,
  createProjectSecretsTestProject,
  createProjectSecretsTestUser,
  type ProjectSecretsTestUser,
} from "tests/secrets/secret/integration/project-secret-test-support";
import { unwrapAsync } from "tests/utils";

const API_VALUE = `dd-api-${crypto.randomUUID()}`;
const APP_VALUE = `dd-app-${crypto.randomUUID()}`;

/**
 * `PUT /projects/:projectId/connectors/:connectorId/key-connection` (ADR
 * 0035): a Datadog key connection whose fields point at project secrets.
 * Removing a referenced secret moves it to `reconnect_required`; saving
 * again restores it.
 */
describe("managed key connection", () => {
  const apiClient = createSecretsTestClient();
  const origin = getBetterAuthTrustedOrigins()[0] ?? "";
  let owner: ProjectSecretsTestUser;
  let projectId: UuidV7;
  const secretIds: Record<string, UuidV7> = {};

  const keyConnection = () =>
    apiClient.api
      .projects({ projectId })
      .connectors({ connectorId: "datadog" })["key-connection"];
  const headers = () => ({ ...owner.authHeaders, origin });
  const keysBody = {
    method: "keys",
    optionChoices: { site: "datadoghq.eu" },
    fields: {
      apiKey: { project: "DD_API_KEY" },
      appKey: { project: "DD_APPLICATION_KEY" },
    },
  };
  const connection = async () => {
    const listed = await unwrapAsync(
      apiClient.api
        .projects({ projectId })
        ["mcp-connections"].get({ headers: owner.authHeaders }),
    );
    return listed.find((each) => each.name === "datadog");
  };

  beforeAll(async () => {
    owner = await createProjectSecretsTestUser("key-owner");
    projectId = await createProjectSecretsTestProject(apiClient, owner);
    for (const [name, value] of [
      ["DD_API_KEY", API_VALUE],
      ["DD_APPLICATION_KEY", APP_VALUE],
    ] as const) {
      const secret = await unwrapAsync(
        apiClient.api
          .projects({ projectId })
          .secrets.post({ name, value }, { headers: owner.authHeaders }),
      );
      secretIds[name] = parseUuidV7(secret.id);
    }
  });

  test("a missing secret, unknown method or missing field is a 422", async () => {
    const cases = [
      [
        {
          ...keysBody,
          fields: { ...keysBody.fields, appKey: { project: "NOPE" } },
        },
        "MANAGED_CONNECTION_SECRET_MISSING",
      ],
      [{ ...keysBody, method: "oauth" }, "MANAGED_CONNECTION_METHOD_INVALID"],
      [
        { ...keysBody, fields: { apiKey: keysBody.fields.apiKey } },
        "MANAGED_CONNECTION_KEY_FIELDS_INVALID",
      ],
      [
        { ...keysBody, optionChoices: { site: "example.com" } },
        "MANAGED_CONNECTION_OPTION_INVALID",
      ],
    ] as const;
    for (const [body, code] of cases) {
      const { error } = await keyConnection().put(body, { headers: headers() });
      expect({ status: error?.status, value: error?.value }).toMatchObject({
        status: 422,
        value: { code },
      });
    }
    expect(await connection()).toBeUndefined();
  });

  test("a member without secrets:write can't save one", async () => {
    const member = await createProjectSecretsTestUser("key-writer");
    await addWriteMember(apiClient, projectId, owner, member);

    const { error } = await keyConnection().put(keysBody, {
      headers: { ...member.authHeaders, origin },
    });

    expect(error?.status).toBe(403);
  });

  test("saves a ready key connection that never shows a value", async () => {
    const saved = await unwrapAsync(
      keyConnection().put(keysBody, { headers: headers() }),
    );

    expect(saved).toMatchObject({
      name: "datadog",
      preset: "datadog",
      state: "ready",
      method: "keys",
      optionChoices: { site: "datadoghq.eu" },
      fields: keysBody.fields,
      generation: 1,
      account: null,
    });
    const text = JSON.stringify([saved, await connection()]);
    expect(text).not.toContain(API_VALUE);
    expect(text).not.toContain(APP_VALUE);
  });

  test("the secrets it reads list it as a user", async () => {
    const usages = await unwrapAsync(
      apiClient.api
        .projects({ projectId })
        ["secret-usages"].get({ headers: owner.authHeaders }),
    );

    expect(usages.map((usage) => usage.secretName)).toEqual([
      "DD_API_KEY",
      "DD_APPLICATION_KEY",
    ]);
    expect(usages[0]?.usedBy).toHaveLength(1);
    expect(usages[0]?.usedBy[0]).toMatchObject({
      kind: "connection",
      name: "datadog",
      label: "Datadog",
      connectorId: "datadog",
      fields: ["apiKey"],
    });
    expect(usages[1]?.usedBy.map((user) => user.fields)).toEqual([["appKey"]]);
    expect(usages[0]?.usedBy[0]?.url).toContain("datadoghq.eu");
  });

  test("switching method replaces the key and bumps generation", async () => {
    const tokenSecret = await unwrapAsync(
      apiClient.api
        .projects({ projectId })
        .secrets.post(
          { name: "DD_ACCESS_TOKEN", value: `tok-${crypto.randomUUID()}` },
          { headers: owner.authHeaders },
        ),
    );
    secretIds["DD_ACCESS_TOKEN"] = parseUuidV7(tokenSecret.id);

    const switched = await unwrapAsync(
      keyConnection().put(
        { method: "token", fields: { token: { project: "DD_ACCESS_TOKEN" } } },
        { headers: headers() },
      ),
    );

    expect(switched).toMatchObject({
      state: "ready",
      method: "token",
      generation: 2,
      fields: { token: { project: "DD_ACCESS_TOKEN" } },
    });
  });

  test("renaming the secret requires a reconnect; saving again restores it", async () => {
    const tokenId = secretIds["DD_ACCESS_TOKEN"];
    if (tokenId === undefined) throw new Error("expected the token secret");
    await unwrapAsync(
      apiClient.api
        .projects({ projectId })
        .secrets({ secretId: tokenId })
        .patch({ name: "DD_TOKEN_RENAMED" }, { headers: owner.authHeaders }),
    );

    expect(await connection()).toMatchObject({
      state: "reconnect_required",
      reasonCode: "secret_missing",
      generation: 2,
    });

    const restored = await unwrapAsync(
      keyConnection().put(
        { method: "token", fields: { token: { project: "DD_TOKEN_RENAMED" } } },
        { headers: headers() },
      ),
    );
    expect(restored).toMatchObject({ state: "ready", generation: 3 });
  });

  test("deleting the secret requires a reconnect", async () => {
    await unwrapAsync(keyConnection().put(keysBody, { headers: headers() }));
    const apiKeyId = secretIds["DD_API_KEY"];
    if (apiKeyId === undefined) throw new Error("expected the API key secret");

    await unwrapAsync(
      apiClient.api
        .projects({ projectId })
        .secrets({ secretId: apiKeyId })
        .delete(undefined, { headers: owner.authHeaders }),
    );

    expect(await connection()).toMatchObject({
      state: "reconnect_required",
      reasonCode: "secret_missing",
    });
  });

  test("the CLI saves it without a trusted origin; the browser route needs one", async () => {
    const tokenBody = {
      method: "token",
      fields: { token: { project: "DD_TOKEN_RENAMED" } },
    };
    const browser = await keyConnection().put(tokenBody, {
      headers: owner.authHeaders,
    });
    expect(browser.error?.status).toBe(403);

    const saved = await unwrapAsync(
      apiClient.api
        .projects({ projectId })
        .connectors({ connectorId: "datadog" })
        ["key-connection"].cli.put(tokenBody, { headers: owner.authHeaders }),
    );

    expect(saved).toMatchObject({ state: "ready", method: "token" });
  });
});
