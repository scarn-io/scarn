/**
 * `context.files` for code steps: reads and writes of the run's project's
 * Files, typed from the step's `Features.files.*` grants.
 *
 * - `list`, `stat`, `read`, `readText` and `readJson`, with any files grant;
 * - `write`, with `write` or `delete`. A write only creates a file unless
 *   the grant covering it has `overwrite: true` (or is `delete`);
 * - `delete` and `move`, with `delete`. A move also needs `write` on its
 *   destination and never replaces a file.
 *
 * The server checks each call's path against the grants, each covering its
 * folder and everything below. The real client goes through the step bridge
 * (`code-step-files-bridge.ts`); every refusal throws a `FilesError`.
 */
import { prettifyError, type ZodType } from "zod";
import type { ArtifactKind } from "../../contracts/artifacts";
import {
  stepBridgeFilesDeleteRequestSchema,
  stepBridgeFilesListRequestSchema,
  stepBridgeFilesMoveRequestSchema,
  stepBridgeFilesPathRequestSchema,
  type FilesListCursor,
  type FilesListSort,
  type StepBridgeFilesDeleteRequest,
  type StepBridgeFilesDeleteResponse,
  type StepBridgeFilesListRequest,
  type StepBridgeFilesListResponse,
  type StepBridgeFilesMoveRequest,
  type StepBridgeFilesMoveResponse,
  type StepBridgeProjectFile,
  type StepBridgeProjectFolder,
} from "../../contracts/step-bridge";
import { FILES_INVALID_ARGUMENTS, FilesError } from "./files-errors";
import {
  FILES_ERROR_CODES,
  PROJECT_FILE_LIMITS,
  projectFilePathProblem,
} from "./files-limits";
import {
  filesBridgeBackend,
  type CodeStepFilesClientOptions,
} from "./code-step-files-bridge";
import type { Grant } from "./step-features";

export type {
  CodeStepFilesClientOptions,
  FilesBridgeFetch,
} from "./code-step-files-bridge";

/** A stored file: its path, revision (for `ifRevision`), size, type and last write. */
export type ProjectFile = StepBridgeProjectFile;

/** A subfolder in a `list` page, with the newest change, file count and size under it. */
export type ProjectFolder = StepBridgeProjectFolder;

/** An entry of a `list` page: a subfolder or a file. */
export type FilesListEntry = ProjectFolder | (ProjectFile & { type: "file" });

export type FilesListOptions = {
  /** Start after this entry: the previous page's `nextAfter`. */
  readonly after?: FilesListCursor;
  /** At most this many entries, 1–200 (200 when omitted). */
  readonly limit?: number;
  /** `name` (the default) or `modified`, newest first. Subfolders always come first. */
  readonly sort?: FilesListSort;
  /** Only entries whose name contains this, ignoring case. */
  readonly q?: string;
  /** Only files of this kind; drops subfolders. */
  readonly kind?: ArtifactKind;
};

export type FilesListPage = {
  readonly items: FilesListEntry[];
  /** Pass as `after` for the next page; null on the last page. */
  readonly nextAfter: FilesListCursor | null;
};

/** What `write` accepts: text (written as UTF-8) or bytes. */
export type FilesWriteData = string | Uint8Array | ArrayBuffer | Blob;

export type FilesWriteOptions = {
  /** Stored as the file's type; inferred from its extension when omitted. */
  readonly contentType?: string;
  /** `0`: only if no file is there; any other number: only if the file is still at it. */
  readonly ifRevision?: number;
};

export type FilesDeleteOptions = {
  /** Only with a single path: `0` if no file is there, else the file's revision. */
  readonly ifRevision?: number;
};

export type FilesMoveResult = StepBridgeFilesMoveResponse;
export type FilesDeleteResult = StepBridgeFilesDeleteResponse;

/** The reads every files grant gives. */
export type FilesReader = {
  /** One page of `folder` (`/` or a folder path): subfolders first, then files. */
  readonly list: (
    folder: string,
    options?: FilesListOptions,
  ) => Promise<FilesListPage>;
  /** The file at `path`, or null when there is none. */
  readonly stat: (path: string) => Promise<ProjectFile | null>;
  /** The file's bytes. Throws `FILES_NOT_FOUND` when there is none. */
  readonly read: (path: string) => Promise<Uint8Array>;
  /** The file's bytes decoded as UTF-8. */
  readonly readText: (path: string) => Promise<string>;
  /** The file parsed as JSON, and checked against `schema` when given. */
  readonly readJson: {
    <T>(path: string, schema: ZodType<T>): Promise<T>;
    (path: string): Promise<unknown>;
  };
};

/** The reads plus `write`, which commits before it returns. */
export type FilesWriter = FilesReader & {
  /**
   * Writes the file and returns it with its new revision. Throws
   * `FILES_ALREADY_EXISTS` when a file is there and the grant can't
   * overwrite it, `FILES_REVISION_CONFLICT` when `ifRevision` doesn't match.
   */
  readonly write: (
    path: string,
    data: FilesWriteData,
    options?: FilesWriteOptions,
  ) => Promise<ProjectFile>;
};

/** Everything, with `delete` and `move`. */
export type FilesDeleter = FilesWriter & {
  /** Deletes the files at `paths`; paths without a file are skipped. */
  readonly delete: (
    paths: string | readonly string[],
    options?: FilesDeleteOptions,
  ) => Promise<FilesDeleteResult>;
  /**
   * Moves or renames a file, or a folder with everything under it, all or
   * nothing. Never replaces a file (`FILES_ALREADY_EXISTS`). Needs `delete`
   * on `from` and `write` on `to`.
   */
  readonly move: (from: string, to: string) => Promise<FilesMoveResult>;
};

type FilesGrantsIn<TGrants extends Grant> = Extract<
  TGrants,
  { resource: "files" }
>;

/**
 * `context.files` for a step whose grants are `TGrants`: the reads with any
 * files grant, `write` with a `write` or `delete` grant, and `delete` and
 * `move` with a `delete` grant.
 */
export type FilesClient<TGrants extends Grant> = [
  Extract<FilesGrantsIn<TGrants>, { action: "delete" }>,
] extends [never]
  ? [Extract<FilesGrantsIn<TGrants>, { action: "write" }>] extends [never]
    ? FilesReader
    : FilesWriter
  : FilesDeleter;

/** True when `TGrants` give the step a `context.files`. */
export type HasFilesClient<TGrants extends Grant> = [
  FilesGrantsIn<TGrants>,
] extends [never]
  ? false
  : true;

/** What a client sends once the arguments are validated; the real and fake clients share it. */
export type FilesBackend = {
  readonly list: (
    request: StepBridgeFilesListRequest,
  ) => StepBridgeFilesListResponse | Promise<StepBridgeFilesListResponse>;
  readonly stat: (
    path: string,
  ) => StepBridgeProjectFile | Promise<StepBridgeProjectFile>;
  readonly read: (path: string) => Uint8Array | Promise<Uint8Array>;
  readonly write: (request: {
    readonly path: string;
    readonly body: Uint8Array<ArrayBuffer>;
    readonly contentType?: string;
    readonly ifRevision?: number;
  }) => StepBridgeProjectFile | Promise<StepBridgeProjectFile>;
  readonly move: (
    request: StepBridgeFilesMoveRequest,
  ) => StepBridgeFilesMoveResponse | Promise<StepBridgeFilesMoveResponse>;
  readonly delete: (
    request: StepBridgeFilesDeleteRequest,
  ) => StepBridgeFilesDeleteResponse | Promise<StepBridgeFilesDeleteResponse>;
};

/** True when `grants` give a code step a `context.files`. */
export function grantsHaveFilesClient(grants: readonly Grant[]): boolean {
  return grants.some((grant) => grant.resource === "files");
}

function parseArgs<T>(
  method: string,
  schema: ZodType<T>,
  // eslint-disable-next-line local/no-unknown-parameter-type -- runtime guard over author-supplied args
  value: unknown,
): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new FilesError(
      `files.${method}: invalid arguments:\n${prettifyError(parsed.error)}`,
      FILES_INVALID_ARGUMENTS,
    );
  }
  return parsed.data;
}

function checkPath(method: string, path: string): void {
  if (typeof path !== "string") {
    throw new FilesError(
      `files.${method}: the path must be a string.`,
      FILES_INVALID_ARGUMENTS,
    );
  }
  if (path === "/") return;
  const problem = projectFilePathProblem(path);
  if (problem !== null) {
    throw new FilesError(
      `files.${method}: file path ${JSON.stringify(path)} ${problem}`,
      FILES_ERROR_CODES.invalidPath,
    );
  }
}

const utf8 = new TextEncoder();

async function toBytes(data: FilesWriteData): Promise<Uint8Array<ArrayBuffer>> {
  if (typeof data === "string") return utf8.encode(data);
  if (data instanceof Uint8Array) {
    return data.buffer instanceof ArrayBuffer
      ? (data as Uint8Array<ArrayBuffer>)
      : data.slice();
  }
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (typeof Blob !== "undefined" && data instanceof Blob) {
    return new Uint8Array(await data.arrayBuffer());
  }
  throw new FilesError(
    "files.write: data must be a string, Uint8Array, ArrayBuffer or Blob.",
    FILES_INVALID_ARGUMENTS,
  );
}

const textDecoder = new TextDecoder("utf-8");

/** Builds `context.files` over any backend, with the methods `grants` allow. */
export function buildFilesClient<TGrants extends Grant>(
  grants: readonly TGrants[],
  backend: FilesBackend,
): FilesClient<TGrants> {
  const actions = new Set(
    grants.flatMap((grant) =>
      grant.resource === "files" ? [grant.action] : [],
    ),
  );

  const list: FilesReader["list"] = async (folder, options = {}) => {
    checkPath("list", folder);
    const request = parseArgs("list", stepBridgeFilesListRequestSchema, {
      folder,
      ...options,
    });
    const page = await backend.list(request);
    return { items: page.items, nextAfter: page.nextAfter };
  };
  const stat: FilesReader["stat"] = async (path) => {
    checkPath("stat", path);
    parseArgs("stat", stepBridgeFilesPathRequestSchema, { path });
    try {
      return await backend.stat(path);
    } catch (error) {
      if (
        error instanceof FilesError &&
        error.code === FILES_ERROR_CODES.notFound
      ) {
        return null;
      }
      throw error;
    }
  };
  const read: FilesReader["read"] = async (path) => {
    checkPath("read", path);
    parseArgs("read", stepBridgeFilesPathRequestSchema, { path });
    return await backend.read(path);
  };
  const readText: FilesReader["readText"] = async (path) =>
    textDecoder.decode(await read(path));
  const readJson = (async <T>(path: string, schema?: ZodType<T>) => {
    const text = await readText(path);
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch (error) {
      throw new FilesError(
        `files.readJson: ${JSON.stringify(path)} isn't valid JSON: ${error instanceof Error ? error.message : String(error)}`,
        FILES_INVALID_ARGUMENTS,
      );
    }
    if (schema === undefined) return value;
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      throw new FilesError(
        `files.readJson: ${JSON.stringify(path)} doesn't match the schema:\n${prettifyError(parsed.error)}`,
        FILES_INVALID_ARGUMENTS,
      );
    }
    return parsed.data;
  }) as FilesReader["readJson"];
  const reader: FilesReader = { list, stat, read, readText, readJson };
  if (!actions.has("write") && !actions.has("delete")) {
    return Object.freeze(reader) as FilesClient<TGrants>;
  }

  const write: FilesWriter["write"] = async (path, data, options = {}) => {
    checkPath("write", path);
    parseArgs("write", stepBridgeFilesPathRequestSchema, { path });
    if (
      options.ifRevision !== undefined &&
      (!Number.isInteger(options.ifRevision) || options.ifRevision < 0)
    ) {
      throw new FilesError(
        "files.write: ifRevision must be a whole number, 0 or more.",
        FILES_INVALID_ARGUMENTS,
      );
    }
    const body = await toBytes(data);
    if (body.byteLength > PROJECT_FILE_LIMITS.maxFileSizeBytes) {
      throw new FilesError(
        `files.write: a file may be at most ${String(PROJECT_FILE_LIMITS.maxFileSizeBytes)} bytes; this one is ${String(body.byteLength)}.`,
        FILES_ERROR_CODES.fileTooLarge,
        { limit: PROJECT_FILE_LIMITS.maxFileSizeBytes },
      );
    }
    return await backend.write({
      path,
      body,
      ...(options.contentType !== undefined
        ? { contentType: options.contentType }
        : {}),
      ...(options.ifRevision !== undefined
        ? { ifRevision: options.ifRevision }
        : {}),
    });
  };
  const writer: FilesWriter = { ...reader, write };
  if (!actions.has("delete")) {
    return Object.freeze(writer) as FilesClient<TGrants>;
  }

  const remove: FilesDeleter["delete"] = async (paths, options = {}) => {
    const list = typeof paths === "string" ? [paths] : [...paths];
    for (const path of list) checkPath("delete", path);
    const request = parseArgs("delete", stepBridgeFilesDeleteRequestSchema, {
      paths: list,
      ...options,
    });
    if (request.ifRevision !== undefined && request.paths.length !== 1) {
      throw new FilesError(
        "files.delete: ifRevision applies to deleting a single file.",
        FILES_INVALID_ARGUMENTS,
      );
    }
    return await backend.delete(request);
  };
  const move: FilesDeleter["move"] = async (from, to) => {
    checkPath("move", from);
    checkPath("move", to);
    const request = parseArgs("move", stepBridgeFilesMoveRequestSchema, {
      from,
      to,
    });
    return await backend.move(request);
  };
  return Object.freeze({
    ...writer,
    delete: remove,
    move,
  });
}

/**
 * The real `context.files` of a code step with `grants`: calls go through
 * the worker's step bridge. Outside a run (no bridge env) every call throws
 * a `FilesError` with code `FILES_UNAVAILABLE`; use `createFakeFiles` in
 * unit tests.
 */
export function createCodeStepFilesClient<TGrants extends Grant>(
  grants: readonly TGrants[],
  options: CodeStepFilesClientOptions = {},
): FilesClient<TGrants> {
  return buildFilesClient(grants, filesBridgeBackend(options));
}
