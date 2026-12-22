import type { ArgumentsCamelCase, Argv, CommandModule } from "yargs";
import { CliError } from "../lib/cli-error";
import { withReporter } from "../lib/command-output";
import {
  withProjectOptions,
  type ProjectArguments,
} from "../lib/connect-project";
import {
  collectPages,
  MAX_LISTED_ENTRIES,
  unwrap,
  type ScarnClient,
} from "../lib/files-api";
import { writeJson, writeText } from "../lib/output";

/**
 * `scarn files find`: name, path and content search across the project's
 * Files and `/runs`. Prints each hit's full path, run outputs under `/runs`
 * with their run folders in UTC, as `ls` shows them; a file found by its
 * content gets an indented line with the text around the match.
 */

export interface FilesFindDependencies {
  connect(
    args: ProjectArguments,
  ): Promise<{ client: ScarnClient; projectId: string }>;
}

const FIND_SCOPES = ["all", "files", "runs"] as const;

type FindScope = (typeof FIND_SCOPES)[number];

const DEFAULT_SCOPE: FindScope = "all";

const MIN_QUERY_LENGTH = 2;

const PAGE_SIZE = 200;

interface FindArguments extends ProjectArguments {
  json: boolean;
  query: string;
  scope: FindScope;
}

export const findCommand = (
  deps: FilesFindDependencies,
): CommandModule<object, FindArguments> => ({
  command: "find <query>",
  describe:
    "Find files and run outputs whose path contains <query>, ignoring case, and text files whose content holds its words",
  builder: (argv: Argv<object>) =>
    withProjectOptions(argv)
      .option("json", {
        type: "boolean",
        default: false,
        describe: "Print the hits as a single JSON document",
      })
      .positional("query", {
        describe: `Text the path must contain, or words the content must hold, at least ${String(MIN_QUERY_LENGTH)} characters`,
        type: "string",
        demandOption: true,
      })
      .option("scope", {
        choices: FIND_SCOPES,
        default: DEFAULT_SCOPE,
        describe: "Search Files, /runs, or both",
      }),
  handler: (args: ArgumentsCamelCase<FindArguments>) =>
    withReporter("files-find", async () => {
      const q = args.query.trim();
      if (q.length < MIN_QUERY_LENGTH) {
        throw new CliError(
          "invalid_usage",
          `Search needs at least ${String(MIN_QUERY_LENGTH)} characters.`,
        );
      }
      const { client, projectId } = await deps.connect(args);
      const found = await collectPages(
        async (after) =>
          unwrap(
            `search for "${q}"`,
            await client.projectFiles.searchProjectFiles({
              path: { projectId },
              query: { q, scope: args.scope, limit: PAGE_SIZE, after },
            }),
          ),
        MAX_LISTED_ENTRIES,
      );
      if (args.json) {
        writeJson(found);
        return;
      }
      if (found.items.length === 0) {
        writeText(`Nothing matches "${q}".`);
        return;
      }
      const lines = found.items.flatMap((hit) => {
        if (hit.area === "runs") {
          return [`${hit.runsPath}${hit.expired ? "  (expired)" : ""}`];
        }
        return hit.match.in === "content"
          ? [hit.path, `    ${hit.match.snippet}`]
          : [hit.path];
      });
      if (found.truncated) {
        lines.push(
          `… showing the first ${String(found.items.length)} hits; narrow the search or use --scope for the rest.`,
        );
      }
      writeText(lines);
    }),
});
