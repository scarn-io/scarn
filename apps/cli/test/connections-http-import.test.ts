import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import yargs from "yargs/yargs";
import { httpConnectionsCommand } from "../src/commands/connections-http";
import type { CliError } from "../src/lib/cli-error";
import {
  clientSecretNameFor,
  readSpecSource,
  secretNameFor,
  type ReadSpec,
} from "../src/lib/connections-http-import";
import {
  parseHttpConnectionFile,
  type HttpConnectionsApi,
} from "../src/lib/connections-http";

/**
 * `scarn connections http import-openapi`: writes a connection file `save`
 * accepts, prints what was left out, and refuses big specs without a filter.
 */

const SDK_FIXTURES = path.join(
  import.meta.dir,
  "../../../packages/sdks/js/test/fixtures/openapi",
);

const noApi = () =>
  Promise.reject(new Error("import-openapi must not call Scarn"));

async function runImport(
  args: readonly string[],
  readSpec: ReadSpec = readSpecSource((file) =>
    Promise.resolve(readFileSync(file, "utf8")),
  ),
): Promise<{ stdout: string; error: CliError | undefined }> {
  const chunks: string[] = [];
  const originalWrite = process.stdout.write.bind(process.stdout);
  process.stdout.write = (chunk: string | Uint8Array) => {
    chunks.push(typeof chunk === "string" ? chunk : chunk.toString());
    return true;
  };
  let error: CliError | undefined;
  try {
    await yargs(["http", "import-openapi", ...args])
      .command(
        httpConnectionsCommand(
          noApi as unknown as () => Promise<{
            projectId: string;
            api: HttpConnectionsApi;
          }>,
          readSpec,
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

describe("scarn connections http import-openapi", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "scarn-openapi-"));
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test("writes a read-only connection file save accepts, with the key placeholder", async () => {
    const out = path.join(dir, "petstore.http.json");
    const { stdout, error } = await runImport([
      path.join(SDK_FIXTURES, "petstore3.json"),
      "--name",
      "petstore",
      "--server",
      "https://petstore3.swagger.io/api/v3",
      "--out",
      out,
    ]);

    expect(error).toBeUndefined();
    const text = readFileSync(out, "utf8");
    const file = JSON.parse(text) as Record<string, unknown>;
    expect(file).toMatchObject({
      baseUrl: "https://petstore3.swagger.io/api/v3",
      requestTool: false,
      readOnly: true,
      headers: { api_key: "{key}" },
      query: {},
      fields: { key: { project: "PETSTORE_API_KEY" } },
    });
    expect(file["operations"]).toHaveLength(19);
    expect(() => parseHttpConnectionFile(text, out)).not.toThrow();
    expect(stdout).toContain(
      "Imported 19 operations from https://petstore3.swagger.io/api/v3",
    );
    expect(stdout).toContain(
      "POST /pet/{petId}/uploadImage requestBody: only JSON bodies are imported",
    );
    expect(stdout).toContain(
      "petstore_auth: OAuth 2 without an authorization code flow isn't supported",
    );
    expect(stdout).toContain("project secret PETSTORE_API_KEY (a placeholder");
    expect(stdout).toContain(
      `scarn connections http save petstore --file ${out}`,
    );
  });

  test("reads YAML and filters by tag and operation", async () => {
    const yamlSpec = path.join(dir, "acme.yaml");
    writeFileSync(
      yamlSpec,
      [
        "openapi: 3.0.3",
        "info: { title: Acme, version: '1' }",
        "servers: [{ url: 'https://api.acme.example/v1' }]",
        "paths:",
        "  /invoices:",
        "    get: { operationId: listInvoices, tags: [billing], summary: List invoices newest first, responses: {} }",
        "  /users:",
        "    get: { operationId: listUsers, tags: [users], summary: List the account's users, responses: {} }",
      ].join("\n"),
    );
    const out = path.join(dir, "acme.http.json");

    const { error } = await runImport([
      yamlSpec,
      "--name",
      "acme",
      "--tag",
      "billing",
      "--out",
      out,
    ]);

    expect(error).toBeUndefined();
    const file = JSON.parse(readFileSync(out, "utf8")) as {
      operations: { name: string }[];
      fields: object;
    };
    expect(file.operations.map((operation) => operation.name)).toEqual([
      "list_invoices",
    ]);
    expect(file.fields).toEqual({});
  });

  test("a big spec without a filter lists tags and fails without writing", async () => {
    const out = path.join(dir, "poke.http.json");
    const { error } = await runImport([
      path.join(SDK_FIXTURES, "pokeapi.json"),
      "--name",
      "poke",
      "--out",
      out,
    ]);

    expect(error?.code).toBe("connection_definition_invalid");
    expect(error?.message).toContain("The spec has 102 operations");
    expect(error?.message).toContain("  pokemon: 32");
    expect(() => readFileSync(out)).toThrow();
  });

  test("lists servers when none is usable", async () => {
    const { error } = await runImport([
      path.join(SDK_FIXTURES, "petstore.json"),
      "--name",
      "pets",
      "--out",
      path.join(dir, "pets.http.json"),
    ]);

    expect(error?.message).toContain("0: http://petstore.swagger.io/v1");
  });

  test("refuses plain http spec URLs", async () => {
    const { error } = await runImport([
      "http://acme.example/openapi.json",
      "--name",
      "acme",
    ]);

    expect(error?.message).toContain("over https");
  });

  test("secret names come from the connection name", () => {
    expect(secretNameFor("acme-billing")).toBe("ACME_BILLING_API_KEY");
    expect(clientSecretNameFor("acme-billing")).toBe(
      "ACME_BILLING_CLIENT_SECRET",
    );
  });

  const oauthSpec = (withKey: boolean) => {
    const file = path.join(dir, `oauth-${String(withKey)}.json`);
    writeFileSync(
      file,
      JSON.stringify({
        openapi: "3.0.3",
        info: { title: "Acme", version: "1" },
        servers: [{ url: "https://api.acme.example/v1" }],
        paths: {
          "/invoices": {
            get: {
              operationId: "listInvoices",
              summary: "List invoices newest first",
              responses: {},
            },
          },
        },
        components: {
          securitySchemes: {
            oauth: {
              type: "oauth2",
              flows: {
                authorizationCode: {
                  authorizationUrl: "https://acme.example/oauth/authorize",
                  tokenUrl: "https://acme.example/oauth/token",
                  scopes: { "invoices:read": "Read invoices" },
                },
              },
            },
            ...(withKey
              ? { key: { type: "apiKey", in: "header", name: "X-Acme-Key" } }
              : {}),
          },
        },
      }),
    );
    return file;
  };

  test("pre-fills OAuth 2 with a placeholder client when the spec has no key", async () => {
    const out = path.join(dir, "acme-oauth.http.json");
    const { stdout, error } = await runImport([
      oauthSpec(false),
      "--name",
      "acme",
      "--out",
      out,
    ]);

    expect(error).toBeUndefined();
    const text = readFileSync(out, "utf8");
    const file = JSON.parse(text) as Record<string, unknown>;
    expect(file).toMatchObject({
      oauth: {
        authorizationUrl: "https://acme.example/oauth/authorize",
        tokenUrl: "https://acme.example/oauth/token",
        scopes: ["invoices:read"],
        client: {
          clientId: "YOUR_CLIENT_ID",
          clientSecret: { project: "ACME_CLIENT_SECRET" },
        },
      },
    });
    expect(file).not.toHaveProperty("headers");
    expect(file).not.toHaveProperty("fields");
    expect(stdout).toContain("replace YOUR_CLIENT_ID with the client ID");
    expect(stdout).toContain("/api/oauth/mcp/callback (web sign-in)");
    expect(stdout).toContain("http://127.0.0.1/callback on any port");
    expect(stdout).toContain("scarn connections connect acme");
    expect(() => parseHttpConnectionFile(text, out)).toThrow(
      "oauth.client.clientId is still YOUR_CLIENT_ID",
    );
    const filled = text.replace("YOUR_CLIENT_ID", "acme-client");
    expect(() => parseHttpConnectionFile(filled, out)).not.toThrow();
  });

  test("prefers a key, and --auth oauth picks OAuth 2 instead", async () => {
    const spec = oauthSpec(true);
    const keyOut = path.join(dir, "acme-key.http.json");
    const oauthOut = path.join(dir, "acme-pick.http.json");

    await runImport([spec, "--name", "acme", "--out", keyOut]);
    const { error } = await runImport([
      spec,
      "--name",
      "acme",
      "--auth",
      "oauth",
      "--out",
      oauthOut,
    ]);

    expect(error).toBeUndefined();
    expect(JSON.parse(readFileSync(keyOut, "utf8"))).toMatchObject({
      headers: { "X-Acme-Key": "{key}" },
    });
    expect(JSON.parse(readFileSync(oauthOut, "utf8"))).toHaveProperty(
      "oauth.client.clientId",
      "YOUR_CLIENT_ID",
    );
  });

  test("--auth oauth fails without an authorization code flow", async () => {
    const { error } = await runImport([
      path.join(SDK_FIXTURES, "petstore3.json"),
      "--name",
      "petstore",
      "--server",
      "https://petstore3.swagger.io/api/v3",
      "--auth",
      "oauth",
      "--out",
      path.join(dir, "never.http.json"),
    ]);

    expect(error?.message).toContain("no OAuth 2 authorization code flow");
  });
});
