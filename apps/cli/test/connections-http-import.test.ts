import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import yargs from "yargs/yargs";
import { httpConnectionsCommand } from "../src/commands/connections-http";
import type { CliError } from "../src/lib/cli-error";
import {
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
      "petstore_auth: OAuth 2 (supported once phase 5 lands)",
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
  });
});
