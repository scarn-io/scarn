import { stat } from "node:fs/promises";
import type { Info as ToolInfo } from "@opencode/plugin/promise/tool";
import type {
  PostApiTaskRunsByTaskRunIdFilesDeletesResponse,
  PostApiTaskRunsByTaskRunIdFilesMovesResponse,
  PostApiTaskRunsByTaskRunIdFilesUploadsByUploadIdRecordResponse,
  PostApiTaskRunsByTaskRunIdFilesUploadsResponse,
} from "@scarn/sdk/client";
import { PROJECT_FILE_LIMITS } from "@scarn/sdk/definitions/steps/files-limits";
import type { FilesGrant } from "./_shared/current-execution";
import {
  capOutput,
  filesGrantsAllowSomewhere,
  filesProblemMessage,
  isProjectPathInput,
  isRevisionInput,
  loadFilesToolContext,
  postFilesCall,
  resolveInWorktree,
  type FilesToolContext,
} from "./_shared/files-tool-support";

export const SCARN_FILES_WRITE_TOOL = "scarn-files-write";
export const SCARN_FILES_MOVE_TOOL = "scarn-files-move";
export const SCARN_FILES_DELETE_TOOL = "scarn-files-delete";

type WriteBody =
  { bytes: Uint8Array<ArrayBuffer> } | { file: string; sizeBytes: number };

async function writeBody(
  context: FilesToolContext,
  input: { content?: unknown; from?: unknown },
): Promise<WriteBody | string> {
  if ((input.content === undefined) === (input.from === undefined)) {
    return "Invalid input: give either `content` (the text to write) or `from` (a file in your worktree), not both.";
  }
  if (input.content !== undefined) {
    if (typeof input.content !== "string") {
      return "Invalid input: `content` must be a string.";
    }
    return { bytes: new TextEncoder().encode(input.content) };
  }
  if (typeof input.from !== "string" || input.from === "") {
    return "Invalid input: `from` must be a path in your worktree.";
  }
  const source = await resolveInWorktree(context.worktree, input.from);
  if (typeof source === "string") return source;
  const found = await stat(source.absolute).catch(() => null);
  if (found === null || !found.isFile()) {
    return `\`${input.from}\` isn't a file in your worktree.`;
  }
  return { file: source.absolute, sizeBytes: found.size };
}

/**
 * Stores the bytes at the presigned URL with an exact `content-length` and
 * no `content-type` unless one is given (Bun adds one for a `Bun.file`
 * body, so a file goes as a stream); `null` when they are stored.
 */
async function putObject(
  context: FilesToolContext,
  uploadUrl: string,
  body: WriteBody,
  sizeBytes: number,
  contentType: string | undefined,
): Promise<string | null> {
  let response: Response;
  try {
    response = await context.fetch(uploadUrl, {
      method: "PUT",
      body: "bytes" in body ? body.bytes : Bun.file(body.file).stream(),
      headers: {
        "content-length": String(sizeBytes),
        ...(contentType === undefined ? {} : { "content-type": contentType }),
      },
    });
  } catch {
    return "storage unreachable";
  }
  await response.body?.cancel().catch(() => undefined);
  return response.ok
    ? null
    : `storage answered HTTP ${String(response.status)}`;
}

/**
 * `scarn-files-write`: writes text or a worktree file to a path. Without
 * `ifRevision` it only creates (it sends `ifRevision: 0`); replacing a file
 * takes the revision from reading it.
 */
export async function writeProjectFile(
  input: {
    path?: unknown;
    content?: unknown;
    from?: unknown;
    contentType?: unknown;
    ifRevision?: unknown;
  },
  directory: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const context = await loadFilesToolContext(directory, fetchImpl);
  if (typeof context === "string") return context;
  if (!isProjectPathInput(input.path)) {
    return "Invalid input: `path` must be a file path such as /reports/summary.md.";
  }
  if (input.ifRevision !== undefined && !isRevisionInput(input.ifRevision)) {
    return "Invalid input: `ifRevision` must be the revision (a whole number from 1) you got from reading the file.";
  }
  if (
    input.contentType !== undefined &&
    (typeof input.contentType !== "string" || input.contentType === "")
  ) {
    return "Invalid input: `contentType` must be a content type such as text/csv.";
  }
  const body = await writeBody(context, input);
  if (typeof body === "string") return body;
  const sizeBytes = "bytes" in body ? body.bytes.byteLength : body.sizeBytes;
  if (sizeBytes > PROJECT_FILE_LIMITS.maxFileSizeBytes) {
    return `Writing ${input.path} failed: a file may be at most ${String(PROJECT_FILE_LIMITS.maxFileSizeBytes)} bytes; this one is ${String(sizeBytes)}.`;
  }
  const verb = `Writing ${input.path}`;
  const contentType = input.contentType;
  const started =
    await postFilesCall<PostApiTaskRunsByTaskRunIdFilesUploadsResponse>(
      context,
      "files-uploads",
      {
        path: input.path,
        sizeBytes,
        ifRevision: input.ifRevision ?? 0,
        ...(contentType === undefined ? {} : { contentType }),
      },
    );
  if (!started.ok) {
    return filesProblemMessage(verb, started.problem, context, input.path);
  }
  const put = await putObject(
    context,
    started.value.uploadUrl,
    body,
    sizeBytes,
    contentType,
  );
  if (put !== null) {
    return `${verb} failed: couldn't store the bytes (${put}). Nothing was written.`;
  }
  const recorded =
    await postFilesCall<PostApiTaskRunsByTaskRunIdFilesUploadsByUploadIdRecordResponse>(
      context,
      `files-uploads/${encodeURIComponent(started.value.uploadId)}/record`,
      { sizeBytes },
    );
  if (!recorded.ok) {
    return filesProblemMessage(verb, recorded.problem, context, input.path);
  }
  const file = recorded.value;
  return JSON.stringify({
    path: file.path,
    revision: file.revision,
    sizeBytes: file.sizeBytes,
    contentType: file.contentType,
  });
}

/** `scarn-files-move`: moves a file, or a folder with everything below it. */
export async function moveProjectFiles(
  input: { from?: unknown; to?: unknown },
  directory: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const context = await loadFilesToolContext(directory, fetchImpl);
  if (typeof context === "string") return context;
  if (!isProjectPathInput(input.from) || !isProjectPathInput(input.to)) {
    return "Invalid input: `from` and `to` must be paths such as /drafts/a.md.";
  }
  const moved =
    await postFilesCall<PostApiTaskRunsByTaskRunIdFilesMovesResponse>(
      context,
      "files-moves",
      { from: input.from, to: input.to },
    );
  if (!moved.ok) {
    return filesProblemMessage(
      `Moving ${input.from} to ${input.to}`,
      moved.problem,
      context,
      input.from,
    );
  }
  return capOutput(JSON.stringify(moved.value));
}

/** `scarn-files-delete`: deletes files; `ifRevision` guards a single one. */
export async function deleteProjectFiles(
  input: { paths?: unknown; ifRevision?: unknown },
  directory: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const context = await loadFilesToolContext(directory, fetchImpl);
  if (typeof context === "string") return context;
  const { paths } = input;
  if (
    !Array.isArray(paths) ||
    paths.length === 0 ||
    !paths.every(isProjectPathInput)
  ) {
    return "Invalid input: `paths` must list file paths such as /drafts/a.md.";
  }
  if (input.ifRevision !== undefined) {
    if (!isRevisionInput(input.ifRevision)) {
      return "Invalid input: `ifRevision` must be the revision (a whole number from 1) you got from reading the file.";
    }
    if (paths.length !== 1) {
      return "Invalid input: `ifRevision` applies to deleting a single file.";
    }
  }
  const deleted =
    await postFilesCall<PostApiTaskRunsByTaskRunIdFilesDeletesResponse>(
      context,
      "files-deletes",
      {
        paths,
        ...(input.ifRevision === undefined
          ? {}
          : { ifRevision: input.ifRevision }),
      },
    );
  if (!deleted.ok) {
    return filesProblemMessage(
      `Deleting ${paths.join(", ")}`,
      deleted.problem,
      context,
      paths[0],
    );
  }
  return capOutput(JSON.stringify(deleted.value));
}

function writeDescription(grants: readonly FilesGrant[]): string {
  const source =
    "Write a file to the project's Files, from `content` (text) or `from` (a file in your worktree, never outside it).";
  const replace = filesGrantsAllowSomewhere(grants, "overwrite")
    ? " Without `ifRevision` it only creates a new file and fails if one exists. To replace a file, read it first (`scarn-files-read` or `scarn-files-list`) and pass its revision as `ifRevision`; if it changed since, the write fails and you read it again."
    : " It only creates new files: writing to a path that holds a file fails.";
  return `${source}${replace} Only paths this step's files grants cover can be written. A write is kept at once, whether your run succeeds or fails. Returns the file's new revision.`;
}

/** The write tool, bound to the plugin's directory; its text follows `grants`. */
export function createFilesWriteTool(
  directory: string,
  grants: readonly FilesGrant[],
): ToolInfo {
  const canOverwrite = filesGrantsAllowSomewhere(grants, "overwrite");
  return {
    name: SCARN_FILES_WRITE_TOOL,
    description: writeDescription(grants),
    input: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Where to write it, such as /reports/summary.md.",
        },
        content: {
          type: "string",
          description: "The text to write. Give this or `from`.",
        },
        from: {
          type: "string",
          description:
            "A file in your worktree to upload, relative to it. Give this or `content`.",
        },
        contentType: {
          type: "string",
          description:
            "The content type, such as text/csv. Default: from the file name.",
        },
        ...(canOverwrite
          ? {
              ifRevision: {
                type: "integer",
                minimum: 1,
                description:
                  "To replace an existing file: the revision you got from reading it. Leave out to create a new file.",
              },
            }
          : {}),
      },
      required: ["path"],
    },
    options: { codemode: false },
    execute: async (input) => ({
      content: await writeProjectFile(
        input as Record<string, unknown>,
        directory,
      ),
    }),
  };
}

/** The move and delete tools, bound to the plugin's directory. */
export function createFilesDeleteTools(directory: string): ToolInfo[] {
  return [
    {
      name: SCARN_FILES_MOVE_TOOL,
      description: `Move or rename a file of the project's Files, or a folder with everything below it (at most ${String(PROJECT_FILE_LIMITS.maxFilesPerMove)} files). Fails if anything already exists at \`to\`. Both paths must be under folders this step may delete in. Kept at once, whether your run succeeds or fails.`,
      input: {
        type: "object",
        properties: {
          from: {
            type: "string",
            description: "The file or folder to move, such as /drafts/a.md.",
          },
          to: {
            type: "string",
            description: "Its new path, such as /final/a.md.",
          },
        },
        required: ["from", "to"],
      },
      options: { codemode: false },
      execute: async (input) => ({
        content: await moveProjectFiles(
          input as Record<string, unknown>,
          directory,
        ),
      }),
    },
    {
      name: SCARN_FILES_DELETE_TOOL,
      description:
        "Delete files of the project's Files. Paths with no file are skipped. With a single path, `ifRevision` (from reading it) deletes it only if it hasn't changed since. Only paths under folders this step may delete in. Kept at once, whether your run succeeds or fails. Returns the deleted paths.",
      input: {
        type: "object",
        properties: {
          paths: {
            type: "array",
            items: { type: "string" },
            minItems: 1,
            description: 'The files to delete, such as ["/drafts/a.md"].',
          },
          ifRevision: {
            type: "integer",
            minimum: 1,
            description:
              "With one path: the revision you got from reading it; the delete fails if the file changed since.",
          },
        },
        required: ["paths"],
      },
      options: { codemode: false },
      execute: async (input) => ({
        content: await deleteProjectFiles(
          input as Record<string, unknown>,
          directory,
        ),
      }),
    },
  ];
}
