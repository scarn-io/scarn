import { beforeAll, describe, expect, test } from "bun:test";
import { getBetterAuthTrustedOrigins } from "@scarn/identity";
import type { UuidV7 } from "@/common/contracts/uuid-v7";
import { createSecretsTestClient } from "tests/secrets/secret/integration/secret-test-support";
import {
  createProjectSecretsTestProject,
  createProjectSecretsTestUser,
  type ProjectSecretsTestUser,
} from "tests/secrets/secret/integration/project-secret-test-support";
import { unwrapAsync } from "tests/utils";

const CLIENT_ID = "acme-client";
const CLIENT_SECRET = `acme-secret-${crypto.randomUUID()}`;

/**
 * `PUT /projects/:projectId/http-connections/:name` with `oauth` settings
 * (ADR 0040, plan decision 13): what saving checks before any sign-in.
 */
describe("saving an HTTP connection that signs in with OAuth", () => {
  const apiClient = createSecretsTestClient();
  const origin = getBetterAuthTrustedOrigins()[0] ?? "";
  let owner: ProjectSecretsTestUser;
  let projectId: UuidV7;

  const oauth = {
    authorizationUrl: "https://auth.acme.example/oauth/authorize",
    tokenUrl: "https://auth.acme.example/oauth/token",
    revocationUrl: "https://auth.acme.example/oauth/revoke",
    scopes: ["invoices.read"],
    client: {
      clientId: CLIENT_ID,
      clientSecret: { project: "ACME_CLIENT_SECRET" },
    },
  };
  const body = {
    label: "Acme",
    baseUrl: "https://api.acme.example/v1",
    operations: [
      {
        name: "list_invoices",
        description: "List invoices, newest first.",
        method: "GET" as const,
        path: "/invoices",
      },
    ],
    oauth,
  };
  const save = (name: string, each: object) =>
    apiClient.api
      .projects({ projectId })
      ["http-connections"]({ name })
      .put(each as typeof body, {
        headers: { ...owner.authHeaders, origin },
      });

  beforeAll(async () => {
    owner = await createProjectSecretsTestUser("http-oauth-save-owner");
    projectId = await createProjectSecretsTestProject(apiClient, owner);
    for (const [name, value] of [
      ["ACME_CLIENT_SECRET", CLIENT_SECRET],
      ["ACME_API_KEY", "acme-key"],
    ] as const) {
      await unwrapAsync(
        apiClient.api
          .projects({ projectId })
          .secrets.post({ name, value }, { headers: owner.authHeaders }),
      );
    }
  });

  const expect422 = async (each: object, code: string) => {
    const { error } = await save("invalid", each);
    expect({ status: error?.status, value: error?.value }).toMatchObject({
      status: 422,
      value: { code },
    });
  };

  test("OAuth URLs must be public https", async () => {
    for (const tokenUrl of [
      "http://auth.acme.example/oauth/token",
      "https://10.0.0.5/oauth/token",
      "https://localhost/oauth/token",
    ]) {
      await expect422(
        { ...body, oauth: { ...oauth, tokenUrl } },
        "MANAGED_CONNECTION_OAUTH_INVALID",
      );
    }
  });

  test("authorizeParams can't set what the sign-in sets", async () => {
    for (const param of ["state", "redirect_uri", "Code_Challenge"]) {
      await expect422(
        { ...body, oauth: { ...oauth, authorizeParams: { [param]: "x" } } },
        "MANAGED_CONNECTION_OAUTH_INVALID",
      );
    }
  });

  test("a key and OAuth together are a conflict", async () => {
    await expect422(
      {
        ...body,
        headers: { "X-Api-Key": "{token}" },
        fields: { token: { project: "ACME_API_KEY" } },
      },
      "MANAGED_CONNECTION_AUTH_CONFLICT",
    );
  });

  test("a client secret that isn't a project secret is a 422", async () => {
    await expect422(
      {
        ...body,
        oauth: {
          ...oauth,
          client: { clientId: CLIENT_ID, clientSecret: { project: "NOPE" } },
        },
      },
      "MANAGED_CONNECTION_SECRET_MISSING",
    );
  });

  test("a new OAuth connection is disconnected and shows no secret", async () => {
    const saved = await unwrapAsync(save("acme-new", body));

    expect(saved).toMatchObject({
      kind: "http",
      method: "oauth",
      state: "disconnected",
      key: null,
    });
    expect(JSON.stringify(saved)).not.toContain(CLIENT_SECRET);
  });
});
