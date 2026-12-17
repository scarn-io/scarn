import { describe, expect } from "bun:test";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { managedKeyHeaders } from "@/connections/managed-mcp-connection/application/managed-key-headers";
import type { ManagedKeySecrets } from "@/connections/managed-mcp-connection/application/managed-key-secrets";
import { CoreError } from "@/lib/errors";
import { concurrentTest } from "tests/utils";

const projectId = createUuidV7();

const secretsOf = (values: Record<string, string>): ManagedKeySecrets => ({
  existingProjectSecretNames: (_projectId: UuidV7, names) =>
    Promise.resolve(new Set(names.filter((name) => name in values))),
  readProjectSecretValues: (_projectId: UuidV7, names) =>
    Promise.resolve(
      new Map(
        names.flatMap((name) =>
          values[name] === undefined ? [] : [[name, values[name]] as const],
        ),
      ),
    ),
});

const datadog = (
  method: string,
  keyFields: Record<string, { project: string }>,
) => ({
  projectId,
  preset: "datadog",
  method,
  optionChoices: {},
  keyFields,
  keyHeaders: null,
});

const custom = (
  keyHeaders: Record<string, string> | null,
  keyFields: Record<string, { project: string }>,
) => ({
  projectId,
  preset: null,
  method: "custom",
  optionChoices: {},
  keyFields,
  keyHeaders,
});

const failureOf = async (promise: Promise<unknown>): Promise<unknown> => {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected a failure");
};

describe("managedKeyHeaders", () => {
  concurrentTest("fills the method's headers from the secrets", async () => {
    const headers = await managedKeyHeaders(
      datadog("keys", {
        apiKey: { project: "DD_API_KEY" },
        appKey: { project: "DD_APPLICATION_KEY" },
      }),
      secretsOf({ DD_API_KEY: "api-value", DD_APPLICATION_KEY: "app-value" }),
    );

    expect(headers).toEqual({
      "DD-API-KEY": "api-value",
      "DD-APPLICATION-KEY": "app-value",
    });
  });

  concurrentTest("a missing secret fails without naming a value", async () => {
    const error = await failureOf(
      managedKeyHeaders(
        datadog("token", { token: { project: "DD_TOKEN" } }),
        secretsOf({}),
      ),
    );

    expect(error).toBeInstanceOf(CoreError);
    expect(error).toMatchObject({ code: "MANAGED_CONNECTION_KEY_UNAVAILABLE" });
  });

  concurrentTest("a method the catalog doesn't have fails", async () => {
    expect(
      await failureOf(managedKeyHeaders(datadog("oauth", {}), secretsOf({}))),
    ).toMatchObject({ code: "MANAGED_CONNECTION_KEY_UNAVAILABLE" });
  });

  concurrentTest(
    "fills a custom connection's own templates from its fields",
    async () => {
      const headers = await managedKeyHeaders(
        custom(
          { Authorization: "Bearer {token}", "X-Org": "{org}" },
          { token: { project: "ACME_TOKEN" }, org: { project: "ACME_ORG" } },
        ),
        secretsOf({ ACME_TOKEN: "t-value", ACME_ORG: "o-value" }),
      );

      expect(headers).toEqual({
        Authorization: "Bearer t-value",
        "X-Org": "o-value",
      });
    },
  );

  concurrentTest("a custom connection whose secret is gone fails", async () => {
    expect(
      await failureOf(
        managedKeyHeaders(
          custom(
            { Authorization: "Bearer {token}" },
            { token: { project: "ACME_TOKEN" } },
          ),
          secretsOf({}),
        ),
      ),
    ).toMatchObject({ code: "MANAGED_CONNECTION_KEY_UNAVAILABLE" });
  });

  concurrentTest("a custom connection with no templates fails", async () => {
    expect(
      await failureOf(
        managedKeyHeaders(
          custom(null, { token: { project: "ACME_TOKEN" } }),
          secretsOf({ ACME_TOKEN: "t" }),
        ),
      ),
    ).toMatchObject({ code: "MANAGED_CONNECTION_KEY_UNAVAILABLE" });
  });
});
