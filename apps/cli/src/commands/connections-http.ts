/**
 * `scarn connections http save <name> --file <path> | test <name> <tool> |
 * import-openapi <spec> --name <name>`: the project's HTTP connections
 * (ADR 0040), plain HTTP APIs the relay serves as MCP. See
 * `lib/connections-http.ts` and `lib/connections-http-import.ts`.
 */
import { readFile, writeFile } from "node:fs/promises";
import type { parseOpenApiText } from "@scarn/sdk/connectors";
import { resolveScarnBaseUrl } from "@scarn/worker";
import type { ArgumentsCamelCase, Argv, CommandModule } from "yargs";
import { CliError } from "../lib/cli-error";
import { withReporter } from "../lib/command-output";
import {
  parseToolInput,
  savedHttpConnectionLines,
  saveHttpConnectionFromFile,
  toolResultError,
  toolResultText,
  type HttpConnectionsApi,
} from "../lib/connections-http";
import {
  importedConnectionLines,
  importOpenApiConnection,
  readSpecSource,
  serverOption,
  type ReadSpec,
} from "../lib/connections-http-import";
import { writeJson, writeText } from "../lib/output";

type CommonArguments = {
  project: string | undefined;
  baseUrl: string | undefined;
  name: string;
  json: boolean;
};

type SaveArguments = CommonArguments & {
  file: string;
  allowWrites: boolean;
};

type TestArguments = CommonArguments & {
  tool: string;
  input: string | undefined;
};

type ImportArguments = {
  spec: string;
  name: string;
  tag: string[] | undefined;
  operation: string[] | undefined;
  server: string | undefined;
  out: string | undefined;
  auth: "key" | "oauth" | undefined;
  json: boolean;
};

/** Opens the project the command names and its connections API. */
export type OpenHttpConnectionsProject = (args: {
  project: string | undefined;
  baseUrl: string | undefined;
}) => Promise<{ projectId: string; api: HttpConnectionsApi }>;

const withCommonOptions = <T>(argv: Argv<T>) =>
  argv
    .positional("name", {
      type: "string",
      demandOption: true,
      describe:
        "The connection's name, which steps use in auth: { connection }",
    })
    .option("project", {
      type: "string",
      describe:
        'The project, as owner/slug (defaults to "project" in .scarn/scarn.jsonc)',
    })
    .option("baseUrl", {
      alias: "base-url",
      type: "string",
      describe: "Scarn app base URL",
    })
    .option("json", {
      type: "boolean",
      default: false,
      describe: "Print the server's answer as a single JSON document",
    });

async function readDefinition(file: string): Promise<string> {
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    throw new CliError(
      "file_not_found",
      `Couldn't read ${file}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

const saveCommand = (
  open: OpenHttpConnectionsProject,
): CommandModule<object, SaveArguments> => ({
  command: "save <name>",
  describe:
    "Save an HTTP connection from a JSON file: { label?, baseUrl, operations, requestTool?, readOnly?, headers?, query?, fields: { field: { project: SECRET_NAME } } }. The file is checked before anything is sent; it names project secrets and never holds a value. Needs the settings:write and secrets:write permissions. Saving again replaces it.",
  builder: (argv) =>
    withCommonOptions(argv)
      .option("file", {
        type: "string",
        demandOption: true,
        describe: "The connection's JSON definition, such as acme.http.json",
      })
      .option("allowWrites", {
        alias: "allow-writes",
        type: "boolean",
        default: false,
        describe:
          "Serve operations that change data too (sets readOnly: false, overriding the file)",
      }),
  handler: (args: ArgumentsCamelCase<SaveArguments>) =>
    withReporter("connections", async () => {
      const text = await readDefinition(args.file);
      const { projectId, api } = await open(args);
      const saved = await saveHttpConnectionFromFile(api, {
        projectId,
        name: args.name,
        text,
        source: args.file,
        allowWrites: args.allowWrites,
      });
      if (args.json) writeJson(saved);
      else
        writeText(
          savedHttpConnectionLines(saved, resolveScarnBaseUrl(args.baseUrl)),
        );
    }),
});

const testCommand = (
  open: OpenHttpConnectionsProject,
): CommandModule<object, TestArguments> => ({
  command: "test <name> <tool>",
  describe:
    "Call one tool of an HTTP connection outside any run, exactly as a run would through the relay, and print its result. Exits non-zero when the tool returns an error. Needs the executions:write permission.",
  builder: (argv) =>
    withCommonOptions(argv)
      .positional("tool", {
        type: "string",
        demandOption: true,
        describe: "The tool: an operation's name, or http_request",
      })
      .option("input", {
        type: "string",
        describe: `The tool's arguments as a JSON object, such as '{"invoiceId":"in_1"}'`,
      }),
  handler: (args: ArgumentsCamelCase<TestArguments>) =>
    withReporter("connections", async () => {
      const input = parseToolInput(args.input);
      const { projectId, api } = await open(args);
      const result = await api.callHttpConnectionTool({
        projectId,
        name: args.name,
        tool: args.tool,
        input,
      });
      if (args.json) writeJson(result);
      else writeText(toolResultText(result));
      if (result.isError) throw toolResultError(args.tool);
    }),
});

const importOpenApiCommand = (
  readSpec: ReadSpec,
): CommandModule<object, ImportArguments> => ({
  command: "import-openapi <spec>",
  describe:
    "Turn an OpenAPI 3.0 or 3.1 spec (a file or https URL, JSON or YAML) into a connection file for `connections http save`: one operation per endpoint, read-only, with the spec's sign-in suggestion pre-filled. Lists what was left out. A spec with more than 40 operations needs --tag or --operation. Nothing is sent to Scarn.",
  builder: (argv) =>
    argv
      .positional("spec", {
        type: "string",
        demandOption: true,
        describe: "The OpenAPI spec: a file path or an https URL",
      })
      .option("name", {
        type: "string",
        demandOption: true,
        describe:
          "The connection's name, used for the default file name and secret",
      })
      .option("tag", {
        type: "string",
        array: true,
        describe: "Import only operations with this tag (repeatable)",
      })
      .option("operation", {
        type: "string",
        array: true,
        describe: "Import only this operationId or tool name (repeatable)",
      })
      .option("server", {
        type: "string",
        describe: "The base URL: an index into the spec's servers, or a URL",
      })
      .option("out", {
        type: "string",
        describe:
          "Where to write the connection file (default <name>.http.json)",
      })
      .option("auth", {
        choices: ["key", "oauth"] as const,
        describe:
          "Which sign-in to pre-fill: an API key or bearer token, or OAuth 2 (default: a key when the spec has one, else OAuth 2)",
      })
      .option("json", {
        type: "boolean",
        default: false,
        describe: "Print the import result as a single JSON document",
      }),
  handler: (args: ArgumentsCamelCase<ImportArguments>) =>
    withReporter("connections", async () => {
      const text = await readSpec(args.spec);
      const out = args.out ?? `${args.name}.http.json`;
      const imported = importOpenApiConnection({
        text,
        source: args.spec,
        name: args.name,
        options: {
          tags: args.tag ?? [],
          operationIds: args.operation ?? [],
          server: serverOption(args.server),
        },
        ...(args.auth === undefined ? {} : { auth: args.auth }),
        parseYaml: (yaml) =>
          Bun.YAML.parse(yaml) as ReturnType<typeof parseOpenApiText>,
      });
      await writeFile(out, `${JSON.stringify(imported.body, null, 2)}\n`);
      if (args.json) writeJson({ file: out, ...imported.result });
      else
        writeText(
          importedConnectionLines(imported, {
            name: args.name,
            out,
            scarnBaseUrl: resolveScarnBaseUrl(),
          }),
        );
    }),
});

/** `scarn connections http <command>`: the project's HTTP connections. */
export const httpConnectionsCommand = (
  open: OpenHttpConnectionsProject,
  readSpec: ReadSpec = readSpecSource((file) => readFile(file, "utf8")),
): CommandModule<object, object> => ({
  command: "http <command>",
  describe: "Manage the project's HTTP connections: plain APIs served as MCP",
  builder: (argv: Argv<object>) =>
    argv
      .command(saveCommand(open))
      .command(testCommand(open))
      .command(importOpenApiCommand(readSpec))
      .demandCommand(1, "An http command is required."),
  handler: () => undefined,
});
