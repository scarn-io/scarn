import type { ArgumentsCamelCase, Argv, CommandModule } from "yargs";
import { CliError } from "../lib/cli-error";
import { withReporter } from "../lib/command-output";
import {
  withProjectOptions,
  type ProjectArguments,
} from "../lib/connect-project";
import { failure, isAlreadyExists, type ScarnClient } from "../lib/files-api";
import { writeJson, writeText } from "../lib/output";
import { formatStoreBytes } from "../lib/store-format";

/**
 * `scarn files save`: Save to Files. Copies a run output (an artifact, or a
 * bundle with `--bundle`) into the project's Files so it outlives the
 * output's retention. Create-only unless `--overwrite`.
 */

export interface FilesSaveDependencies {
  connect(
    args: ProjectArguments,
  ): Promise<{ client: ScarnClient; projectId: string }>;
}

interface SaveArguments extends ProjectArguments {
  json: boolean;
  id: string;
  path: string;
  bundle: boolean;
  overwrite: boolean;
}

/** `kept/` → `/kept/`: a leading slash, keeping a trailing one. */
const saveDestination = (value: string): string => {
  const trimmed = value.trim();
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
};

export const saveCommand = (
  deps: FilesSaveDependencies,
): CommandModule<object, SaveArguments> => ({
  command: "save <id> <path>",
  describe:
    "Copy a run output (artifact, or bundle with --bundle) into Files; refuses to replace a file without --overwrite",
  builder: (argv: Argv<object>) =>
    withProjectOptions(argv)
      .option("json", {
        type: "boolean",
        default: false,
        describe: "Print the API response as a single JSON document",
      })
      .positional("id", {
        describe: "The artifact's id, or the bundle's with --bundle",
        type: "string",
        demandOption: true,
      })
      .positional("path", {
        describe:
          "Where to save it, e.g. /reports/out.html; ending in / keeps the artifact's name. A bundle's files go under this folder",
        type: "string",
        demandOption: true,
      })
      .option("bundle", {
        type: "boolean",
        default: false,
        describe: "The id is a bundle's; copy all its files as a folder",
      })
      .option("overwrite", {
        type: "boolean",
        default: false,
        describe: "Replace files already at the destination",
      }),
  handler: (args: ArgumentsCamelCase<SaveArguments>) =>
    withReporter("files-save", async () => {
      const destination = saveDestination(args.path);
      const { client, projectId } = await deps.connect(args);
      const saved = await client.projectFiles.saveRunOutputToFiles({
        path: { projectId },
        body: {
          ...(args.bundle ? { bundleId: args.id } : { artifactId: args.id }),
          destination,
          ...(args.overwrite ? {} : { ifRevision: 0 }),
        },
      });
      if (saved.error !== undefined) {
        if (!args.overwrite && isAlreadyExists(saved.error)) {
          const taken = saved.error.meta?.["path"];
          throw new CliError(
            "file_exists",
            `${typeof taken === "string" ? taken : destination} already exists. Pass --overwrite to replace it.`,
          );
        }
        throw failure(`save ${args.id} to ${destination}`, saved.error);
      }
      const { files } = saved.data;
      if (args.json) {
        writeJson(saved.data);
        return;
      }
      const [only] = files;
      if (files.length === 1 && only) {
        writeText(
          `Saved ${args.id} to ${only.path} (revision ${String(only.revision)}, ${formatStoreBytes(only.sizeBytes)}).`,
        );
        return;
      }
      const bytes = files.reduce((sum, file) => sum + file.sizeBytes, 0);
      writeText(
        `Saved ${String(files.length)} files to ${destination} (${formatStoreBytes(bytes)}).`,
      );
    }),
});
