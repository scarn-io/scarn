import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import yargs from "yargs/yargs";
import { httpConnectionsCommand } from "../src/commands/connections-http";
import type { CliError } from "../src/lib/cli-error";
import {
  parseHttpConnectionFile,
  parseToolInput,
  savedHttpConnectionLines,
  saveHttpConnectionFromFile,
  toolResultText,
  type HttpConnectionBody,
  type HttpConnectionsApi,
  type SavedHttpConnection,
} from "../src/lib/connections-http";

/**
 * `scarn connections http save | test`: the file is checked against the SDK's
 * operation rules before anything is sent, and the answer's advice printed.
 */

const PROJECT_ID = "0198f2c4-0000-7000-8000-0000000000aa";

const DEFINITION = {
  label: "Acme",
  baseUrl: "https://api.acme.example/v1",
  operations: [
    {
      name: "list_invoices",
      description: "List invoices, newest first.",
      method: "GET",
      path: "/invoices",
    },
  ],
  headers: { Authorization: "Bearer {token}" },
  fields: { token: { project: "ACME_TOKEN" } },
};

const OAUTH_DEFINITION = {
  baseUrl: "https://api.acme.example/v1",
  operations: DEFINITION.operations,
  oauth: {
    authorizationUrl: "https://acme.example/oauth/authorize",
    tokenUrl: "https://acme.example/oauth/token",
    scopes: ["invoices:read"],
    authorizeParams: { access_type: "offline" },
    client: {
      clientId: "acme-client",
      clientSecret: { project: "ACME_CLIENT_SECRET" },
    },
  },
};

const savedFrom = (
  body: HttpConnectionBody,
  extra: Partial<SavedHttpConnection> = {},
): SavedHttpConnection =>
  ({
    name: "acme",
    label: "Acme",
    resource: body.baseUrl,
    http: {
      baseUrl: body.baseUrl,
      operations: body.operations,
      requestTool: body.requestTool ?? false,
      readOnly: body.readOnly ?? true,
      ...(body.oauth === undefined
        ? {}
        : { oauth: { scopes: [], ...body.oauth } }),
    },
    method: "custom",
    headers: body.headers ?? {},
    query: body.query ?? {},
    fields: body.fields ?? {},
    warnings: [],
    suggestedConnector: null,
    ...extra,
  }) as unknown as SavedHttpConnection;

function fakeApi(extra: Partial<SavedHttpConnection> = {}) {
  const saved: { name: string; body: HttpConnectionBody }[] = [];
  const api: HttpConnectionsApi = {
    saveHttpConnection: ({ name, body }) => {
      saved.push({ name, body });
      return Promise.resolve(savedFrom(body, extra));
    },
    callHttpConnectionTool: () =>
      Promise.resolve({ isError: false, content: [] }),
  };
  return { api, saved };
}

const save = (
  api: HttpConnectionsApi,
  definition: string | object,
  allowWrites = false,
) =>
  saveHttpConnectionFromFile(api, {
    projectId: PROJECT_ID,
    name: "acme",
    text:
      typeof definition === "string" ? definition : JSON.stringify(definition),
    source: "acme.http.json",
    allowWrites,
  });

const failure = async (promise: Promise<SavedHttpConnection>) => {
  try {
    await promise;
  } catch (caught) {
    return caught as CliError;
  }
  throw new Error("expected a failure");
};

describe("scarn connections http save", () => {
  test("sends the file's body and prints the saved connection", async () => {
    const { api, saved } = fakeApi();

    const lines = savedHttpConnectionLines(await save(api, DEFINITION));

    expect(saved).toEqual([{ name: "acme", body: DEFINITION as never }]);
    expect(lines[0]).toBe(
      'Saved the HTTP connection "acme" to https://api.acme.example/v1: 1 operation, read-only.',
    );
    expect(lines).toContain("  {token}: project secret ACME_TOKEN");
    expect(lines.join("\n")).not.toContain("Warning");
  });

  test("--allow-writes overrides the file's readOnly", async () => {
    const { api, saved } = fakeApi();

    const lines = savedHttpConnectionLines(
      await save(api, { ...DEFINITION, readOnly: true }, true),
    );

    expect(saved[0]?.body.readOnly).toBe(false);
    expect(lines[0]).toContain("writes allowed");
  });

  test("prints warnings, the query-key note and a catalog hint", async () => {
    const { api } = fakeApi({
      warnings: ["list_invoices: the description is missing or short"],
      suggestedConnector: { id: "stripe", label: "Stripe" },
    });

    const lines = savedHttpConnectionLines(
      await save(api, {
        ...DEFINITION,
        headers: {},
        query: { api_key: "{token}" },
      }),
    );
    const text = lines.join("\n");

    expect(text).toContain(
      "Warning: list_invoices: the description is missing or short",
    );
    expect(text).toContain("the key is sent in the URL (api_key)");
    expect(text).toContain("scarn connections set-key stripe");
  });

  test.each([
    ["not JSON", "{ nope", "it isn't valid JSON"],
    ["an unknown key", { ...DEFINITION, extra: 1 }, "extra"],
    [
      "a private base URL",
      { ...DEFINITION, baseUrl: "https://10.0.0.5/v1" },
      "must be a public https URL",
    ],
    [
      "a placeholder without a field",
      { ...DEFINITION, headers: { Authorization: "Bearer {secret}" } },
      "{secret} has no entry in fields",
    ],
    [
      "no key template",
      { ...DEFINITION, headers: {} },
      "at least one header or query template",
    ],
    [
      "a repeated operation",
      {
        ...DEFINITION,
        operations: [DEFINITION.operations[0], DEFINITION.operations[0]],
      },
      'name "list_invoices" is repeated',
    ],
    [
      "an operation declaring the key's header",
      {
        ...DEFINITION,
        operations: [
          {
            ...DEFINITION.operations[0],
            params: { header: { Authorization: { type: "string" } } },
          },
        ],
      },
      "Authorization",
    ],
  ])("%s is refused before any request", async (_, definition, message) => {
    const { api, saved } = fakeApi();

    const error = await failure(save(api, definition));

    expect(error.code).toBe("connection_definition_invalid");
    expect(error.message).toContain("acme.http.json can't be saved");
    expect(error.message).toContain(message);
    expect(saved).toEqual([]);
  });

  test.each([
    [
      "oauth with a key",
      { ...OAUTH_DEFINITION, headers: { Authorization: "Bearer {token}" } },
      "oauth signs in instead of a key: remove headers",
    ],
    [
      "a private token URL",
      {
        ...OAUTH_DEFINITION,
        oauth: { ...OAUTH_DEFINITION.oauth, tokenUrl: "https://localhost/t" },
      },
      'oauth.tokenUrl "https://localhost/t" must be a public https URL',
    ],
    [
      "a reserved authorize parameter",
      {
        ...OAUTH_DEFINITION,
        oauth: {
          ...OAUTH_DEFINITION.oauth,
          authorizeParams: { redirect_uri: "x", access_type: "offline" },
        },
      },
      "oauth.authorizeParams can't set redirect_uri",
    ],
    [
      "a client without a secret",
      {
        ...OAUTH_DEFINITION,
        oauth: { ...OAUTH_DEFINITION.oauth, client: { clientId: "c" } },
      },
      "oauth.client.clientSecret",
    ],
  ])("%s is refused before any request", async (_, definition, message) => {
    const { api, saved } = fakeApi();

    const error = await failure(save(api, definition));

    expect(error.message).toContain(message);
    expect(saved).toEqual([]);
  });

  test("an OAuth connection is sent as is and points at connect", async () => {
    const { api, saved } = fakeApi();

    const lines = savedHttpConnectionLines(
      await save(api, OAUTH_DEFINITION),
      "https://scarn.example.com",
    );
    const text = lines.join("\n");

    expect(saved[0]?.body).toEqual(OAUTH_DEFINITION as never);
    expect(text).toContain(
      "client acme-client, secret from project secret ACME_CLIENT_SECRET",
    );
    expect(text).toContain("scarn connections connect acme");
    expect(text).toContain(
      "https://scarn.example.com/api/oauth/mcp/callback for the web app",
    );
    expect(text).not.toContain("scarn connections http test");
  });

  test("the parsed body keeps only what the file has", () => {
    expect(parseHttpConnectionFile(JSON.stringify(DEFINITION), "f")).toEqual(
      DEFINITION as never,
    );
  });
});

async function runHttp(
  args: readonly string[],
  api: HttpConnectionsApi,
): Promise<{ stdout: string; error: CliError | undefined }> {
  const chunks: string[] = [];
  const originalWrite = process.stdout.write.bind(process.stdout);
  process.stdout.write = (chunk: string | Uint8Array) => {
    chunks.push(typeof chunk === "string" ? chunk : chunk.toString());
    return true;
  };
  let error: CliError | undefined;
  try {
    await yargs([...args])
      .command(
        httpConnectionsCommand(() =>
          Promise.resolve({ projectId: PROJECT_ID, api }),
        ),
      )
      .strict()
      .exitProcess(false)
      .showHelpOnFail(false)
      .fail((message, caught) => {
        throw caught instanceof Error ? caught : new Error(message);
      })
      .parseAsync();
  } catch (caught) {
    error = caught as CliError;
  } finally {
    process.stdout.write = originalWrite;
  }
  return { stdout: chunks.join(""), error };
}

describe("the http commands", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "scarn-http-"));
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  const fileWith = (name: string, definition: object) => {
    const file = path.join(dir, name);
    writeFileSync(file, JSON.stringify(definition));
    return file;
  };

  test("save reads --file and prints the saved connection", async () => {
    const { api, saved } = fakeApi();
    const file = fileWith("acme.http.json", DEFINITION);

    const { stdout, error } = await runHttp(
      ["http", "save", "acme", "--file", file],
      api,
    );

    expect(error).toBeUndefined();
    expect(saved).toHaveLength(1);
    expect(stdout).toContain('Saved the HTTP connection "acme"');
  });

  test("save with a bad file sends nothing", async () => {
    const { api, saved } = fakeApi();
    const file = fileWith("bad.http.json", { ...DEFINITION, baseUrl: "x" });

    const { error } = await runHttp(
      ["http", "save", "acme", "--file", file],
      api,
    );

    expect(error?.code).toBe("connection_definition_invalid");
    expect(saved).toEqual([]);
  });

  test("test prints the result and fails on isError", async () => {
    const calls: unknown[] = [];
    const api: HttpConnectionsApi = {
      ...fakeApi().api,
      callHttpConnectionTool: (input) => {
        calls.push(input);
        return Promise.resolve({
          isError: true,
          content: [{ type: "text", text: "Acme answered HTTP 422" }],
        });
      },
    };

    const { stdout, error } = await runHttp(
      ["http", "test", "acme", "refund_invoice", "--input", '{"id":"in_1"}'],
      api,
    );

    expect(calls).toEqual([
      {
        projectId: PROJECT_ID,
        name: "acme",
        tool: "refund_invoice",
        input: { id: "in_1" },
      },
    ]);
    expect(stdout).toContain("Acme answered HTTP 422");
    expect(error?.code).toBe("connection_tool_error");
  });

  test("test --json prints the result as JSON and succeeds", async () => {
    const { stdout, error } = await runHttp(
      ["http", "test", "acme", "list_invoices", "--json"],
      fakeApi().api,
    );

    expect(error).toBeUndefined();
    expect(JSON.parse(stdout)).toEqual({ isError: false, content: [] });
  });
});

describe("scarn connections http test", () => {
  test("--input must be a JSON object", () => {
    expect(parseToolInput(undefined)).toEqual({});
    expect(parseToolInput('{"invoiceId":"in_1"}')).toEqual({
      invoiceId: "in_1",
    });
    for (const input of ["[1]", "nope", "3"]) {
      expect(() => parseToolInput(input)).toThrow(
        "--input must be a JSON object",
      );
    }
  });

  test("prints the result's text blocks", () => {
    expect(
      toolResultText({
        isError: true,
        content: [
          { type: "text", text: "Acme answered HTTP 422" },
          { type: "image", data: "x" },
        ],
      }),
    ).toBe('Acme answered HTTP 422\n{\n  "type": "image",\n  "data": "x"\n}');
  });
});
