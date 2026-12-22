import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { ArgumentsCamelCase, Argv, CommandModule } from "yargs";
import { realActionIo } from "../lib/action-support";
import { CliError } from "../lib/cli-error";
import { withReporter } from "../lib/command-output";
import { withConfirmOption } from "../lib/confirm-action";
import { findCommand } from "./files-find";
import { saveCommand } from "./files-save";
import {
  connectProject,
  withProjectOptions,
  type ProjectArguments,
} from "../lib/connect-project";
import {
  failure,
  isAlreadyExists,
  isRunsPath,
  listFolder,
  listRunLevel,
  MAX_LISTED_ENTRIES,
  normalizeFilesPath,
  resolveRunLevel,
  runsSegments,
  unwrap,
  type FilesSort,
  type ScarnClient,
} from "../lib/files-api";
import {
  formatFileEntries,
  formatFilesUsage,
  formatRunEntries,
} from "../lib/files-format";
import { writeJson, writeText } from "../lib/output";
import { PROJECT_ACTIONS } from "../lib/resolve-project-ref";
import { formatStoreBytes } from "../lib/store-format";
import {
  currentRevision,
  downloadUrlFor,
  putBytes,
  putTarget,
} from "../lib/files-transfer";
import { downloadToNewFile } from "../lib/task-run-debug-dependencies";

/**
 * `scarn files`: browse, read and write the project's files. `ls /runs/...`
 * browses run outputs by their display names (UTC), and `get` downloads one.
 * Every verb prints text by default and the API body with `--json`.
 */

/** What the verbs reach the API, the disk and the prompt through; tests pass fakes. */
export interface FilesDependencies {
  connect(
    args: ProjectArguments,
  ): Promise<{ client: ScarnClient; projectId: string }>;
  readLocalFile(filePath: string): Promise<Uint8Array<ArrayBuffer>>;
  upload(url: string, bytes: Uint8Array<ArrayBuffer>): Promise<void>;
  download(url: string, outPath: string): Promise<{ bytes: number }>;
  confirm(message: string, yes: boolean): Promise<boolean>;
}

const realDependencies: FilesDependencies = {
  async connect(args) {
    const api = await connectProject(args, PROJECT_ACTIONS.files);
    return { client: api.client, projectId: api.projectId };
  },
  readLocalFile: async (filePath) => new Uint8Array(await readFile(filePath)),
  upload: putBytes,
  download: (url, outPath) => downloadToNewFile(url, outPath),
  confirm: (message, yes) => realActionIo.confirm(message, yes),
};

interface FilesArguments extends ProjectArguments {
  json: boolean;
}

const withFilesOptions = <T>(argv: Argv<T>) =>
  withProjectOptions(argv).option("json", {
    type: "boolean",
    default: false,
    describe: "Print the API response as a single JSON document",
  });

const withPathPositional = <T>(argv: Argv<T>, describe: string) =>
  argv.positional("path", { describe, type: "string", demandOption: true });

// ls

interface LsArguments extends FilesArguments {
  folder: string | undefined;
  long: boolean;
  sort: FilesSort | undefined;
}

const moreNote = (shown: number) =>
  `… showing the first ${String(shown)} entries; use --json or narrow the folder for the rest.`;

const lsCommand = (
  deps: FilesDependencies,
): CommandModule<object, LsArguments> => ({
  command: "ls [folder]",
  describe:
    "List a folder (default /); /runs/... browses run outputs by name, in UTC",
  builder: (argv: Argv<object>) =>
    withFilesOptions(argv)
      .positional("folder", {
        describe:
          'The folder, e.g. /reports or "/runs/nightly/2026-12-20 14:05 · 3f9a"; ids work in place of /runs names',
        type: "string",
      })
      .option("long", {
        alias: "l",
        type: "boolean",
        default: false,
        describe: "Show size, last modified (UTC) and who wrote each file",
      })
      .option("sort", {
        choices: ["name", "modified"] as const,
        describe: "Sort by name, or by last modified, newest first",
      }),
  handler: (args: ArgumentsCamelCase<LsArguments>) =>
    withReporter("files-ls", async () => {
      const folder = normalizeFilesPath(args.folder);
      const { client, projectId } = await deps.connect(args);
      if (isRunsPath(folder)) {
        const query = await resolveRunLevel(
          client,
          projectId,
          runsSegments(folder),
        );
        const listed = await listRunLevel(client, projectId, query, {
          sort: args.sort,
          max: MAX_LISTED_ENTRIES,
          what: folder,
        });
        if (args.json) {
          writeJson(listed);
          return;
        }
        const lines = formatRunEntries(folder, listed.items, args);
        if (listed.truncated) lines.push(moreNote(listed.items.length));
        writeText(lines);
        return;
      }
      const listed = await listFolder(client, projectId, folder, args.sort);
      if (args.json) {
        writeJson(listed);
        return;
      }
      const lines = formatFileEntries(folder, listed.items, args);
      if (listed.truncated) lines.push(moreNote(listed.items.length));
      writeText(lines);
    }),
});

// get

interface GetArguments extends FilesArguments {
  path: string;
  out: string | undefined;
}

const getCommand = (
  deps: FilesDependencies,
): CommandModule<object, GetArguments> => ({
  command: "get <path>",
  describe:
    "Download a file, or a run output under /runs, to --out or ./<file name>",
  builder: (argv: Argv<object>) =>
    withPathPositional(
      withFilesOptions(argv),
      "The file's path, e.g. /reports/weekly.md",
    ).option("out", {
      type: "string",
      describe:
        "Where to save it (default ./<file name>); an existing file is never overwritten",
    }),
  handler: (args: ArgumentsCamelCase<GetArguments>) =>
    withReporter("files-get", async () => {
      const filePath = normalizeFilesPath(args.path);
      const { client, projectId } = await deps.connect(args);
      const { url, name } = await downloadUrlFor(client, projectId, filePath);
      const outPath = path.resolve(args.out ?? name);
      if (existsSync(outPath)) {
        throw new CliError(
          "invalid_usage",
          `${outPath} already exists; pass --out with a new path.`,
        );
      }
      const { bytes } = await deps.download(url, outPath);
      if (args.json) writeJson({ path: filePath, outPath, sizeBytes: bytes });
      else
        writeText(
          `Saved ${filePath} (${formatStoreBytes(bytes)}) to ${outPath}`,
        );
    }),
});

// put

interface PutArguments extends FilesArguments {
  local: string;
  path: string;
  overwrite: boolean;
}

const putCommand = (
  deps: FilesDependencies,
): CommandModule<object, PutArguments> => ({
  command: "put <local> <path>",
  describe:
    "Upload a local file to a path; refuses to replace a file without --overwrite",
  builder: (argv: Argv<object>) =>
    withPathPositional(
      withFilesOptions(argv).positional("local", {
        describe: "The local file to upload",
        type: "string",
        demandOption: true,
      }),
      "Where to write it, e.g. /reports/weekly.md; ending in / keeps the local name",
    ).option("overwrite", {
      type: "boolean",
      default: false,
      describe: "Replace the file if one is already at the path",
    }),
  handler: (args: ArgumentsCamelCase<PutArguments>) =>
    withReporter("files-put", async () => {
      const filePath = putTarget(args.local, args.path);
      const bytes = await deps.readLocalFile(args.local).catch(() => {
        throw new CliError(
          "invalid_usage",
          `Could not read ${args.local}: no such file.`,
        );
      });
      const { client, projectId } = await deps.connect(args);
      const ifRevision = args.overwrite
        ? await currentRevision(client, projectId, filePath)
        : 0;
      const started = await client.projectFiles.createProjectFileUpload({
        path: { projectId },
        body: { path: filePath, sizeBytes: bytes.byteLength, ifRevision },
      });
      if (started.error !== undefined) {
        if (!args.overwrite && isAlreadyExists(started.error)) {
          throw new CliError(
            "file_exists",
            `${filePath} already exists. Pass --overwrite to replace it.`,
          );
        }
        throw failure(`upload to ${filePath}`, started.error);
      }
      await deps.upload(started.data.uploadUrl, bytes);
      const file = unwrap(
        `record the upload to ${filePath}`,
        await client.projectFiles.recordProjectFileUpload({
          path: { projectId, uploadId: started.data.uploadId },
          body: { sizeBytes: bytes.byteLength },
        }),
      );
      if (args.json) writeJson(file);
      else
        writeText(
          `Wrote ${file.path} (revision ${String(file.revision)}, ${formatStoreBytes(file.sizeBytes)}).`,
        );
    }),
});

// mv

interface MvArguments extends FilesArguments {
  from: string;
  to: string;
}

const mvCommand = (
  deps: FilesDependencies,
): CommandModule<object, MvArguments> => ({
  command: "mv <from> <to>",
  describe:
    "Move or rename a file or folder, with everything under it; never replaces a file",
  builder: (argv: Argv<object>) =>
    withFilesOptions(argv)
      .positional("from", {
        describe: "The file or folder to move",
        type: "string",
        demandOption: true,
      })
      .positional("to", {
        describe: "Its new path",
        type: "string",
        demandOption: true,
      }),
  handler: (args: ArgumentsCamelCase<MvArguments>) =>
    withReporter("files-mv", async () => {
      const from = normalizeFilesPath(args.from);
      const to = normalizeFilesPath(args.to);
      const { client, projectId } = await deps.connect(args);
      const moved = unwrap(
        `move ${from} to ${to}`,
        await client.projectFiles.moveProjectFiles({
          path: { projectId },
          body: { from, to },
        }),
      );
      if (args.json) writeJson(moved);
      else
        writeText(
          `Moved ${from} to ${to} (${String(moved.moved.length)} ${moved.moved.length === 1 ? "file" : "files"}).`,
        );
    }),
});

// rm

interface RmArguments extends FilesArguments {
  paths: string[];
  yes: boolean;
}

const rmCommand = (
  deps: FilesDependencies,
): CommandModule<object, RmArguments> => ({
  command: "rm <paths..>",
  describe: "Delete files; paths without a file are skipped",
  builder: (argv: Argv<object>) =>
    withConfirmOption(withFilesOptions(argv)).positional("paths", {
      describe: "The files to delete",
      type: "string",
      array: true,
      demandOption: true,
    }),
  handler: (args: ArgumentsCamelCase<RmArguments>) =>
    withReporter("files-rm", async () => {
      const paths = args.paths.map(String).map(normalizeFilesPath);
      const message =
        paths.length === 1
          ? `Delete ${paths[0] ?? ""}?`
          : `Delete ${String(paths.length)} files?`;
      if (!(await deps.confirm(message, args.yes))) {
        writeText("Nothing deleted.");
        return;
      }
      const { client, projectId } = await deps.connect(args);
      const deleted = unwrap(
        "delete files",
        await client.projectFiles.deleteProjectFiles({
          path: { projectId },
          body: { paths },
        }),
      );
      if (args.json) {
        writeJson(deleted);
        return;
      }
      const skipped = paths.filter((p) => !deleted.deleted.includes(p));
      writeText([
        `Deleted ${String(deleted.deleted.length)} ${deleted.deleted.length === 1 ? "file" : "files"}, freed ${formatStoreBytes(deleted.bytesFreed)}.`,
        ...(skipped.length === 0 ? [] : [`No file at ${skipped.join(", ")}.`]),
      ]);
    }),
});

// usage

const usageCommand = (
  deps: FilesDependencies,
): CommandModule<object, FilesArguments> => ({
  command: "usage",
  describe: "Show the project's files and bytes against the plan's limits",
  builder: (argv: Argv<object>) => withFilesOptions(argv),
  handler: (args: ArgumentsCamelCase<FilesArguments>) =>
    withReporter("files-usage", async () => {
      const { client, projectId } = await deps.connect(args);
      const usage = unwrap(
        "read the files' usage",
        await client.projectFiles.getProjectFilesUsage({
          path: { projectId },
        }),
      );
      if (args.json) writeJson(usage);
      else writeText(formatFilesUsage(usage));
    }),
});

// parent

/** Builds `scarn files` over `deps`; tests pass fake dependencies. */
export function createFilesCommand(
  deps: FilesDependencies = realDependencies,
): CommandModule<object, object> {
  return {
    command: "files <command>",
    describe: "Browse, read and write the project's files and run outputs",
    builder: (argv) =>
      argv
        .command(lsCommand(deps))
        .command(getCommand(deps))
        .command(findCommand(deps))
        .command(putCommand(deps))
        .command(saveCommand(deps))
        .command(mvCommand(deps))
        .command(rmCommand(deps))
        .command(usageCommand(deps))
        .demandCommand(1, "A files command is required."),
    handler: () => undefined,
  };
}

export const filesCommand = createFilesCommand();
