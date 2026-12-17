import { beforeAll, describe, expect, test } from "bun:test";
import { getBetterAuthTrustedOrigins } from "@scarn/identity";
import type { UuidV7 } from "@/common/contracts/uuid-v7";
import { createSecretsTestClient } from "tests/secrets/secret/integration/secret-test-support";
import {
  addWriteMember,
  createProjectSecretsTestProject,
  createProjectSecretsTestUser,
  type ProjectSecretsTestUser,
} from "tests/secrets/secret/integration/project-secret-test-support";
import { unwrapAsync } from "tests/utils";

const TOKEN_VALUE = `acme-${crypto.randomUUID()}`;

/**
 * `PUT /projects/:projectId/custom-key-connections/:name` (decision 8): a
 * key connection to a URL outside the catalog with its own header
 * templates, whose fields point at project secrets.
 */
describe("custom key connection", () => {
  const apiClient = createSecretsTestClient();
  const origin = getBetterAuthTrustedOrigins()[0] ?? "";
  let owner: ProjectSecretsTestUser;
  let projectId: UuidV7;

  const customKey = (name = "acme") =>
    apiClient.api.projects({ projectId })["custom-key-connections"]({ name });
  const headers = () => ({ ...owner.authHeaders, origin });
  const body = {
    label: "Acme",
    url: "https://mcp.acme.example/mcp/",
    headers: { Authorization: "Bearer {token}" },
    fields: { token: { project: "ACME_TOKEN" } },
  };

  beforeAll(async () => {
    owner = await createProjectSecretsTestUser("custom-key-owner");
    projectId = await createProjectSecretsTestProject(apiClient, owner);
    await unwrapAsync(
      apiClient.api
        .projects({ projectId })
        .secrets.post(
          { name: "ACME_TOKEN", value: TOKEN_VALUE },
          { headers: owner.authHeaders },
        ),
    );
  });

  test("bad URLs, templates and missing secrets are a 422", async () => {
    const cases = [
      [
        { ...body, url: "http://mcp.acme.example/mcp" },
        "MANAGED_CONNECTION_RESOURCE_INVALID",
      ],
      [
        { ...body, url: "https://mcp.acme.example/mcp?x=1" },
        "MANAGED_CONNECTION_RESOURCE_INVALID",
      ],
      [
        { ...body, headers: { Authorization: "Bearer {tokn}" } },
        "MANAGED_CONNECTION_KEY_HEADERS_INVALID",
      ],
      [
        {
          ...body,
          fields: { ...body.fields, org: { project: "ACME_TOKEN" } },
        },
        "MANAGED_CONNECTION_KEY_HEADERS_INVALID",
      ],
      [
        { ...body, fields: { token: { project: "NOPE" } } },
        "MANAGED_CONNECTION_SECRET_MISSING",
      ],
    ] as const;
    for (const [each, code] of cases) {
      const { error } = await customKey().put(each, { headers: headers() });
      expect({ status: error?.status, value: error?.value }).toMatchObject({
        status: 422,
        value: { code },
      });
    }
  });

  test("a member without settings:write can't save one", async () => {
    const member = await createProjectSecretsTestUser("custom-key-writer");
    await addWriteMember(apiClient, projectId, owner, member);

    const { error } = await customKey().put(body, {
      headers: { ...member.authHeaders, origin },
    });

    expect(error?.status).toBe(403);
  });

  test("saves a ready custom key connection that never shows a value", async () => {
    const saved = await unwrapAsync(
      customKey().put(body, { headers: headers() }),
    );

    expect(saved).toMatchObject({
      name: "acme",
      label: "Acme",
      preset: null,
      resource: "https://mcp.acme.example/mcp",
      state: "ready",
      method: "custom",
      generation: 1,
      fields: body.fields,
      headers: body.headers,
      key: { method: "custom", fields: body.fields, headers: body.headers },
    });
    const listed = await unwrapAsync(
      apiClient.api
        .projects({ projectId })
        ["mcp-connections"].get({ headers: owner.authHeaders }),
    );
    expect(listed.find((each) => each.name === "acme")?.key).toEqual(saved.key);
    expect(JSON.stringify([saved, listed])).not.toContain(TOKEN_VALUE);
  });

  test("its secret's Used by names the custom URL", async () => {
    const usages = await unwrapAsync(
      apiClient.api
        .projects({ projectId })
        ["secret-usages"].get({ headers: owner.authHeaders }),
    );

    expect(usages.map((usage) => usage.secretName)).toEqual(["ACME_TOKEN"]);
    expect(usages[0]?.usedBy).toHaveLength(1);
    expect(usages[0]?.usedBy[0]).toMatchObject({
      name: "acme",
      connectorId: null,
      url: "https://mcp.acme.example/mcp",
      fields: ["token"],
    });
  });

  test("saving again replaces it and bumps generation; the CLI route needs no origin", async () => {
    const browser = await customKey().put(body, {
      headers: owner.authHeaders,
    });
    expect(browser.error?.status).toBe(403);

    const replaced = await unwrapAsync(
      customKey().cli.put(
        {
          ...body,
          url: "https://mcp.acme.example/v2/mcp",
          headers: { "X-Api-Key": "{token}" },
        },
        { headers: owner.authHeaders },
      ),
    );

    expect(replaced).toMatchObject({
      resource: "https://mcp.acme.example/v2/mcp",
      headers: { "X-Api-Key": "{token}" },
      generation: 2,
    });
  });

  test("another connection on the same URL is a 409", async () => {
    const { error } = await customKey("acme-two").put(
      { ...body, url: "https://mcp.acme.example/v2/mcp" },
      { headers: headers() },
    );

    expect({ status: error?.status, value: error?.value }).toMatchObject({
      status: 409,
      value: { code: "MANAGED_CONNECTION_EXISTS" },
    });
  });
});
