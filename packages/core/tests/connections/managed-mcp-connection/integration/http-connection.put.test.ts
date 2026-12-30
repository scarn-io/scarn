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

const listInvoices = {
  name: "list_invoices",
  description: "List invoices, newest first.",
  method: "GET" as const,
  path: "/invoices",
};

const refundInvoice = {
  name: "refund_invoice",
  description: "Refund part or all of a paid invoice.",
  method: "POST" as const,
  path: "/invoices/{invoiceId}/refunds",
  params: { path: { invoiceId: { type: "string" } } },
};

/**
 * `PUT /projects/:projectId/http-connections/:name` (ADR 0040): a plain HTTP
 * API the relay serves as MCP, with its operations and a key whose fields
 * point at project secrets.
 */
describe("HTTP connection", () => {
  const apiClient = createSecretsTestClient();
  const origin = getBetterAuthTrustedOrigins()[0] ?? "";
  let owner: ProjectSecretsTestUser;
  let projectId: UuidV7;

  const httpConnection = (name = "acme") =>
    apiClient.api.projects({ projectId })["http-connections"]({ name });
  const headers = () => ({ ...owner.authHeaders, origin });
  const body = {
    label: "Acme",
    baseUrl: "https://api.acme.example/v1/",
    operations: [listInvoices, refundInvoice],
    headers: { Authorization: "Bearer {token}" },
    fields: { token: { project: "ACME_TOKEN" } },
  };

  const expect422 = async (each: object, code: string) => {
    const { error } = await httpConnection().put(each as typeof body, {
      headers: headers(),
    });
    expect({ status: error?.status, value: error?.value }).toMatchObject({
      status: 422,
      value: { code },
    });
    return error?.value;
  };

  beforeAll(async () => {
    owner = await createProjectSecretsTestUser("http-conn-owner");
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

  test("a base URL that isn't public https is a 422", async () => {
    for (const baseUrl of [
      "http://api.acme.example/v1",
      "https://10.0.0.5/v1",
      "https://localhost/v1",
      "https://api.acme.example/v1?x=1",
      "https://user:pw@api.acme.example/v1",
    ]) {
      await expect422(
        { ...body, baseUrl },
        "MANAGED_CONNECTION_RESOURCE_INVALID",
      );
    }
  });

  test("operations with problems are a 422 listing them", async () => {
    const clash = {
      ...listInvoices,
      name: "get_invoice",
      path: "/invoices/{id}",
      params: {
        path: { id: { type: "string" } },
        query: { id: { type: "string" } },
      },
    };
    const reservedHeader = {
      ...listInvoices,
      params: { header: { Authorization: { type: "string" } } },
    };
    const tooMany = Array.from({ length: 101 }, (_, index) => ({
      ...listInvoices,
      name: `list_invoices_${String(index)}`,
    }));
    for (const operations of [
      [clash],
      [reservedHeader],
      tooMany,
      [listInvoices, listInvoices],
    ]) {
      const value = await expect422(
        { ...body, operations },
        "MANAGED_CONNECTION_OPERATIONS_INVALID",
      );
      expect(JSON.stringify(value)).toContain("problems");
    }
  });

  test("an operation can't declare the key's query key", async () => {
    await expect422(
      {
        ...body,
        headers: {},
        query: { api_key: "{token}" },
        operations: [
          {
            ...listInvoices,
            params: { query: { api_key: { type: "string" } } },
          },
        ],
      },
      "MANAGED_CONNECTION_OPERATIONS_INVALID",
    );
  });

  test("bad templates and missing secrets are a 422", async () => {
    await expect422(
      { ...body, headers: { Authorization: "Bearer {tokn}" } },
      "MANAGED_CONNECTION_KEY_HEADERS_INVALID",
    );
    await expect422(
      { ...body, fields: { token: { project: "NOPE" } } },
      "MANAGED_CONNECTION_SECRET_MISSING",
    );
  });

  test("a member without settings:write can't save one", async () => {
    const member = await createProjectSecretsTestUser("http-conn-writer");
    await addWriteMember(apiClient, projectId, owner, member);

    const { error } = await httpConnection().put(body, {
      headers: { ...member.authHeaders, origin },
    });

    expect(error?.status).toBe(403);
  });

  test("saves a ready, read-only HTTP connection that never shows a value", async () => {
    const saved = await unwrapAsync(
      httpConnection().put(body, { headers: headers() }),
    );

    expect(saved).toMatchObject({
      name: "acme",
      label: "Acme",
      preset: null,
      kind: "http",
      resource: "https://api.acme.example/v1",
      issuerOrigin: "https://api.acme.example",
      state: "ready",
      method: "custom",
      generation: 1,
      fields: body.fields,
      headers: body.headers,
      query: {},
      http: {
        baseUrl: "https://api.acme.example/v1",
        operations: body.operations,
        requestTool: false,
        readOnly: true,
      },
      warnings: [],
      suggestedConnector: null,
    });
    const listed = await unwrapAsync(
      apiClient.api
        .projects({ projectId })
        ["mcp-connections"].get({ headers: owner.authHeaders }),
    );
    const shown = listed.find((each) => each.name === "acme");
    expect(shown).toMatchObject({ kind: "http", http: saved.http });
    const one = await unwrapAsync(
      apiClient.api
        .projects({ projectId })
        ["mcp-connections"]({ connectionId: saved.id })
        .get({ headers: owner.authHeaders }),
    );
    expect(one).toMatchObject({
      kind: "http",
      http: saved.http,
      key: { method: "custom", headers: body.headers, query: {} },
    });
    expect(JSON.stringify([saved, listed, one])).not.toContain(TOKEN_VALUE);
  });

  test("saving again replaces the definition and bumps generation; the CLI route needs no origin", async () => {
    const browser = await httpConnection().put(body, {
      headers: owner.authHeaders,
    });
    expect(browser.error?.status).toBe(403);

    const replaced = await unwrapAsync(
      httpConnection().cli.put(
        {
          ...body,
          operations: [listInvoices],
          readOnly: false,
          requestTool: true,
          headers: {},
          query: { api_key: "{token}" },
        },
        { headers: owner.authHeaders },
      ),
    );

    expect(replaced).toMatchObject({
      generation: 2,
      headers: {},
      query: { api_key: "{token}" },
      key: { query: { api_key: "{token}" } },
      http: {
        operations: [listInvoices],
        readOnly: false,
        requestTool: true,
      },
    });
  });

  test("another HTTP connection may share the base URL, and a catalog API host is suggested", async () => {
    const shared = await unwrapAsync(
      httpConnection("acme-users").put(body, { headers: headers() }),
    );
    expect(shared.resource).toBe("https://api.acme.example/v1");

    const github = await unwrapAsync(
      httpConnection("gh").put(
        {
          ...body,
          baseUrl: "https://api.github.com",
          operations: [{ ...listInvoices, description: "" }],
        },
        { headers: headers() },
      ),
    );
    expect(github.suggestedConnector).toEqual({
      id: "github-mcp",
      label: "GitHub MCP",
    });
    expect(github.warnings).toHaveLength(1);
  });

  test("a name taken by an MCP connection is a 409, and the custom key route won't take an HTTP connection's name", async () => {
    await unwrapAsync(
      apiClient.api
        .projects({ projectId })
        ["custom-key-connections"]({ name: "mcp-acme" })
        .put(
          {
            url: "https://mcp.acme.example/mcp",
            headers: { Authorization: "Bearer {token}" },
            fields: { token: { project: "ACME_TOKEN" } },
          },
          { headers: headers() },
        ),
    );

    const { error } = await httpConnection("mcp-acme").put(body, {
      headers: headers(),
    });
    expect({ status: error?.status, value: error?.value }).toMatchObject({
      status: 409,
      value: { code: "MANAGED_CONNECTION_EXISTS" },
    });

    const custom = await apiClient.api
      .projects({ projectId })
      ["custom-key-connections"]({ name: "acme" })
      .put(
        {
          url: "https://mcp.acme.example/other",
          headers: { Authorization: "Bearer {token}" },
          fields: { token: { project: "ACME_TOKEN" } },
        },
        { headers: headers() },
      );
    expect(custom.error?.status).toBe(409);
  });
});
