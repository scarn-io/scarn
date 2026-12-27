/**
 * `scarn connections http save <name> --file <path> | test <name> <tool>`:
 * the project's HTTP connections (ADR 0040), plain HTTP APIs the relay
 * serves as MCP. See `lib/connections-http.ts`.
 */
import { readFile } from "node:fs/promises";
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
      else writeText(savedHttpConnectionLines(saved));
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

/** `scarn connections http <command>`: the project's HTTP connections. */
export const httpConnectionsCommand = (
  open: OpenHttpConnectionsProject,
): CommandModule<object, object> => ({
  command: "http <command>",
  describe: "Manage the project's HTTP connections: plain APIs served as MCP",
  builder: (argv: Argv<object>) =>
    argv
      .command(saveCommand(open))
      .command(testCommand(open))
      .demandCommand(1, "An http command is required."),
  handler: () => undefined,
});
