import { describe, expect, test } from "bun:test";
import type { CliError } from "../src/lib/cli-error";
import {
  addKeyConnection,
  parseAssignments,
  setKeyConnection,
  type CustomKeyConnectionBody,
  type KeyConnectionBody,
  type KeyConnectionsApi,
  type ProjectConnector,
  type SavedCustomKeyConnection,
  type SavedKeyConnection,
} from "../src/lib/connections-key";

/**
 * `scarn connections set-key <connector>`: the request names project secrets
 * only, checked against the catalog before anything is saved.
 */

const PROJECT_ID = "0198f2c4-0000-7000-8000-0000000000aa";

const DATADOG = {
  id: "datadog",
  label: "Datadog",
  options: [
    {
      name: "site",
      label: "Datadog site",
      default: "datadoghq.com",
      choices: { "datadoghq.com": "US1", "datadoghq.eu": "EU1" },
    },
  ],
  auth: [
    {
      id: "oauth",
      type: "oauth",
      label: "Sign in with Datadog",
      fields: [],
      available: true,
    },
    {
      id: "token",
      type: "apiKey",
      label: "Personal or service access token",
      fields: [
        { name: "token", label: "Access token", env: "DD_ACCESS_TOKEN" },
      ],
      available: true,
    },
    {
      id: "keys",
      type: "apiKey",
      label: "API and application keys",
      fields: [
        { name: "apiKey", label: "API key", env: "DD_API_KEY" },
        { name: "appKey", label: "Application key", env: "DD_APPLICATION_KEY" },
      ],
      available: true,
    },
  ],
} as unknown as ProjectConnector;

const NOTION = {
  id: "notion",
  label: "Notion",
  options: [],
  auth: [
    {
      id: "oauth",
      type: "oauth",
      label: "Sign in with Notion",
      fields: [],
      available: true,
    },
  ],
} as unknown as ProjectConnector;

function fakeKeyApi() {
  const saved: { connectorId: string; body: KeyConnectionBody }[] = [];
  const savedCustom: { name: string; body: CustomKeyConnectionBody }[] = [];
  const api: KeyConnectionsApi = {
    listConnectors: () => Promise.resolve([DATADOG, NOTION]),
    saveKeyConnection: ({ connectorId, body }) => {
      saved.push({ connectorId, body });
      return Promise.resolve({
        name: "datadog",
        label: "Datadog",
        method: body.method,
        optionChoices: body.optionChoices ?? { site: "datadoghq.com" },
        fields: body.fields,
        readOnly: body.readOnly ?? null,
      } as unknown as SavedKeyConnection);
    },
    saveCustomKeyConnection: ({ name, body }) => {
      savedCustom.push({ name, body });
      return Promise.resolve({
        name,
        resource: body.url,
        headers: body.headers,
        fields: body.fields,
      } as unknown as SavedCustomKeyConnection);
    },
  };
  return { api, saved, savedCustom };
}

const rejection = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return error as CliError;
  }
  throw new Error("expected a rejection");
};

describe("scarn connections set-key", () => {
  test("saves the fields as project secret names and prints no value", async () => {
    const { api, saved } = fakeKeyApi();

    const lines = await setKeyConnection(api, {
      projectId: PROJECT_ID,
      connectorId: "datadog",
      method: "token",
      fields: ["token=DD_ACCESS_TOKEN"],
      options: ["site=datadoghq.eu"],
    });

    expect(saved).toEqual([
      {
        connectorId: "datadog",
        body: {
          method: "token",
          optionChoices: { site: "datadoghq.eu" },
          fields: { token: { project: "DD_ACCESS_TOKEN" } },
        },
      },
    ]);
    expect(lines).toEqual([
      'Saved the Datadog connection "datadog" (method token, site=datadoghq.eu).',
      "  token: project secret DD_ACCESS_TOKEN",
      "Steps in this project can use it now.",
    ]);
  });

  test("--allow-writes sends readOnly false and says writes are allowed", async () => {
    const { api, saved } = fakeKeyApi();

    const lines = await setKeyConnection(api, {
      projectId: PROJECT_ID,
      connectorId: "datadog",
      method: "token",
      fields: ["token=DD_ACCESS_TOKEN"],
      options: [],
      readOnly: false,
    });

    expect(saved[0]?.body).toMatchObject({ readOnly: false });
    expect(lines).toContain("Writes allowed: every operation is served.");
  });

  test("a service with several key methods needs --method", async () => {
    const { api, saved } = fakeKeyApi();

    const error = await rejection(
      setKeyConnection(api, {
        projectId: PROJECT_ID,
        connectorId: "datadog",
        method: undefined,
        fields: ["token=DD_ACCESS_TOKEN"],
        options: [],
      }),
    );

    expect(error.code).toBe("connection_key_invalid");
    expect(error.message).toContain(
      "pass --method: token (token); keys (apiKey, appKey)",
    );
    expect(saved).toEqual([]);
  });

  test("a missing field names every field the method needs", async () => {
    const { api } = fakeKeyApi();

    const error = await rejection(
      setKeyConnection(api, {
        projectId: PROJECT_ID,
        connectorId: "datadog",
        method: "keys",
        fields: ["apiKey=DD_API_KEY"],
        options: [],
      }),
    );

    expect(error.message).toContain(
      "--field apiKey=<secret name> (API key) --field appKey=<secret name> (Application key)",
    );
  });

  test("an unknown option choice lists the choices", async () => {
    const { api } = fakeKeyApi();

    const error = await rejection(
      setKeyConnection(api, {
        projectId: PROJECT_ID,
        connectorId: "datadog",
        method: "token",
        fields: ["token=DD_ACCESS_TOKEN"],
        options: ["site=datadoghq.mars"],
      }),
    );

    expect(error.message).toBe(
      "--option site must be one of datadoghq.com, datadoghq.eu.",
    );
  });

  test("a service without a key method points at connect", async () => {
    const { api } = fakeKeyApi();

    const error = await rejection(
      setKeyConnection(api, {
        projectId: PROJECT_ID,
        connectorId: "notion",
        method: undefined,
        fields: [],
        options: [],
      }),
    );

    expect(error.message).toContain("scarn connections connect notion");
  });

  test("an unknown service lists the connectors", async () => {
    const { api } = fakeKeyApi();

    const error = await rejection(
      setKeyConnection(api, {
        projectId: PROJECT_ID,
        connectorId: "datadawg",
        method: undefined,
        fields: [],
        options: [],
      }),
    );

    expect(error.message).toContain(
      "Catalog connectors: datadog, notion. This project's code defines no connectors.",
    );
  });

  test("a flag without name=value or given twice is refused", () => {
    expect(() => parseAssignments("field", ["token"])).toThrow(
      '--field takes name=value, got "token".',
    );
    expect(() => parseAssignments("field", ["token=A", "token=B"])).toThrow(
      "--field token is given more than once.",
    );
  });
});

describe("scarn connections add-key", () => {
  test("saves the URL, header templates and secret names, and prints no value", async () => {
    const { api, savedCustom } = fakeKeyApi();

    const lines = await addKeyConnection(api, {
      projectId: PROJECT_ID,
      name: "acme",
      url: "https://mcp.acme.example/mcp",
      headers: ["Authorization=Bearer {token}"],
      fields: ["token=ACME_TOKEN"],
    });

    expect(savedCustom).toEqual([
      {
        name: "acme",
        body: {
          url: "https://mcp.acme.example/mcp",
          headers: { Authorization: "Bearer {token}" },
          fields: { token: { project: "ACME_TOKEN" } },
        },
      },
    ]);
    expect(lines).toEqual([
      'Saved the key connection "acme" to https://mcp.acme.example/mcp.',
      "  Authorization: Bearer {token}",
      "  {token}: project secret ACME_TOKEN",
      "Steps in this project can use it now.",
    ]);
  });

  test("a placeholder without a field, or a field no header uses, is an error", async () => {
    const { api, savedCustom } = fakeKeyApi();
    const add = (headers: string[], fields: string[]) =>
      rejection(
        addKeyConnection(api, {
          projectId: PROJECT_ID,
          name: "acme",
          url: "https://mcp.acme.example/mcp",
          headers,
          fields,
        }),
      );

    expect((await add(["X-Key={key}"], [])).message).toContain(
      "--field key=<secret name>",
    );
    expect((await add(["X-Key={key}"], ["key=K", "org=O"])).message).toContain(
      "No header uses the field org",
    );
    expect((await add([], [])).message).toContain("--header");
    expect(savedCustom).toEqual([]);
  });
});
