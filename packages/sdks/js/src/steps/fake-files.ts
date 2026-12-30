/**
 * A fake `context.files` for unit-testing a code step's `fn` without a Scarn
 * run. `createFakeFiles(features)` takes the step's own features, so it has
 * the same methods the step's context has, and keeps files in memory.
 *
 * It follows the server's rules: every call needs a files grant covering
 * its path, each grant covering its folder and everything below
 * (`FILES_GRANT_MISSING`); `write` implies `read` and `delete` implies
 * `write` with `overwrite`. A write without an overwrite grant only creates
 * (`FILES_ALREADY_EXISTS`); every write bumps the revision; `ifRevision` 0
 * means "only if missing", any other number "only if still at it"
 * (`FILES_REVISION_CONFLICT`). A move needs `delete` on its source and
 * `write` on its destination, moves a file or a whole folder, keeps ids and
 * revisions, and never replaces a file. Paths are checked as the server
 * checks them, `/runs` included. The clock is `options.now`.
 */
import { GRANT } from "../brands";
import type { ArtifactKind } from "../contracts/artifacts";
import type {
  StepBridgeFilesListEntry,
  StepBridgeProjectFile,
} from "../contracts/step-bridge";
import { buildFilesClient, type FilesClient } from "./code-step-files-client";
import { FilesError } from "./files-errors";
import {
  FILES_ERROR_CODES,
  filesGrantsCover,
  isReservedProjectFilePath,
  isUnderFolder,
  PROJECT_FILE_LIMITS,
  projectFilePathProblem,
  type FilesAction,
} from "./files-limits";
import type {
  CodeStepFeature,
  FeatureGrants,
  FilesGrant,
  Grant,
} from "./step-features";

/** A file the fake holds, with its bytes. */
export type FakeFile = StepBridgeProjectFile & { readonly data: Uint8Array };

export type FakeFilesOptions = {
  /** Files the project already has, at revision 1 unless given, written without any grant check. */
  readonly files?: readonly {
    readonly path: string;
    readonly data: string | Uint8Array | ArrayBuffer;
    readonly contentType?: string;
    readonly revision?: number;
  }[];
  /** The clock; defaults to the real time. */
  readonly now?: () => Date;
};

/** The fake client, plus the stored files to assert on. */
export type FakeFiles<TGrants extends Grant> = FilesClient<TGrants> & {
  /** Every stored file, by path. */
  readonly files: () => FakeFile[];
  /** The stored file's bytes decoded as UTF-8, or null when there is none. */
  readonly text: (path: string) => string | null;
};

const CONTENT_TYPE_BY_EXTENSION: Readonly<Record<string, string>> = {
  html: "text/html",
  htm: "text/html",
  css: "text/css",
  js: "text/javascript",
  json: "application/json",
  md: "text/markdown",
  txt: "text/plain",
  csv: "text/csv",
  xml: "application/xml",
  pdf: "application/pdf",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
};

const FALLBACK_CONTENT_TYPE = "application/octet-stream";

const extensionOf = (path: string): string | null => {
  const base = path.slice(path.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : null;
};

const contentTypeOf = (path: string, given: string | undefined): string => {
  if (given) return given;
  const extension = extensionOf(path);
  return (
    (extension ? CONTENT_TYPE_BY_EXTENSION[extension] : undefined) ??
    FALLBACK_CONTENT_TYPE
  );
};

const kindOf = (contentType: string): ArtifactKind => {
  const mediaType = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (mediaType.startsWith("video/")) return "video";
  if (mediaType.startsWith("image/")) return "image";
  return "generic";
};

const utf8 = new TextEncoder();
const decoder = new TextDecoder("utf-8");

const compareText = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0;

const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

let fakeIdCounter = 0;
const nextId = (): string => {
  fakeIdCounter += 1;
  return `00000000-0000-7000-8000-${fakeIdCounter.toString(16).padStart(12, "0")}`;
};

/**
 * A fake `context.files` for a code step with `features`, for unit tests:
 * `fn(input, { artifactsDir, fail: failStep, run: createFakeRun(), files: createFakeFiles(step features) })`.
 */
export function createFakeFiles<
  const TFeatures extends readonly CodeStepFeature[],
>(
  features: TFeatures,
  options: FakeFilesOptions = {},
): FakeFiles<FeatureGrants<TFeatures>> {
  const grants = features.flatMap((feature) =>
    feature[GRANT] ? [feature[GRANT]] : [],
  );
  const filesGrants = grants.filter(
    (grant): grant is FilesGrant => grant.resource === "files",
  );
  const now = options.now ?? (() => new Date());
  const stored = new Map<string, FakeFile>();

  const refuse = (message: string, code: string, limit?: number) =>
    new FilesError(message, code, limit === undefined ? {} : { limit });

  const checkFilePath = (method: string, path: string) => {
    const problem = projectFilePathProblem(path);
    if (problem !== null) {
      throw refuse(
        `files.${method} was refused: file path ${JSON.stringify(path)} ${problem}`,
        FILES_ERROR_CODES.invalidPath,
      );
    }
    if (isReservedProjectFilePath(path)) {
      throw refuse(
        `files.${method} was refused: /runs is reserved for run outputs and is read-only: ${JSON.stringify(path)}`,
        FILES_ERROR_CODES.reservedPath,
      );
    }
  };

  const checkFolderPath = (method: string, path: string) => {
    if (path !== "/") checkFilePath(method, path);
  };

  const requireGrant = (method: string, action: FilesAction, path: string) => {
    if (!filesGrantsCover(filesGrants, action, path)) {
      throw refuse(
        `files.${method} was refused: this step may not ${action} ${JSON.stringify(path)}: it has no files ${action} grant covering it`,
        FILES_ERROR_CODES.grantMissing,
      );
    }
  };

  const checkRevision = (
    method: string,
    path: string,
    existing: FakeFile | undefined,
    ifRevision: number | undefined,
  ) => {
    if (ifRevision === undefined) return;
    const actual = existing?.revision ?? 0;
    if (actual !== ifRevision) {
      throw refuse(
        `files.${method} was refused: the file at ${JSON.stringify(path)} is at revision ${String(actual)}, not ${String(ifRevision)}`,
        FILES_ERROR_CODES.revisionConflict,
      );
    }
  };

  const toBridgeFile = (file: FakeFile): StepBridgeProjectFile => {
    const copy: StepBridgeProjectFile & { data?: Uint8Array } = { ...file };
    delete copy.data;
    return copy;
  };

  const store = (
    path: string,
    data: Uint8Array,
    contentType: string | undefined,
    revision?: number,
  ): FakeFile => {
    const at = now().toISOString();
    const previous = stored.get(path);
    const type = contentTypeOf(path, contentType);
    const file: FakeFile = {
      id: previous?.id ?? nextId(),
      path,
      name: nameOf(path),
      revision: revision ?? (previous?.revision ?? 0) + 1,
      sizeBytes: data.byteLength,
      contentType: type,
      kind: kindOf(type),
      createdAt: previous?.createdAt ?? at,
      updatedAt: at,
      updatedByUserId: null,
      updatedByTaskRunId: null,
      data,
    };
    stored.set(path, file);
    return file;
  };

  for (const seed of options.files ?? []) {
    const data =
      typeof seed.data === "string"
        ? utf8.encode(seed.data)
        : new Uint8Array(seed.data);
    store(seed.path, data, seed.contentType, seed.revision ?? 1);
  }

  const found = (method: string, path: string): FakeFile => {
    const file = stored.get(path);
    if (file === undefined) {
      throw refuse(
        `files.${method} was refused: no file or folder at ${JSON.stringify(path)}`,
        FILES_ERROR_CODES.notFound,
      );
    }
    return file;
  };

  const sorted = () =>
    [...stored.values()].sort((left, right) =>
      compareText(left.path, right.path),
    );

  const client = buildFilesClient(grants, {
    list: ({ folder, after, limit, sort = "name", q, kind }) => {
      checkFolderPath("list", folder);
      requireGrant("list", "read", folder);
      const prefix = folder === "/" ? "/" : `${folder}/`;
      const folders = new Map<
        string,
        { updatedAt: string; fileCount: number; sizeBytes: number }
      >();
      const files: StepBridgeFilesListEntry[] = [];
      for (const file of sorted()) {
        if (!file.path.startsWith(prefix)) continue;
        const rest = file.path.slice(prefix.length);
        const slash = rest.indexOf("/");
        if (slash === -1) {
          files.push({ type: "file", ...toBridgeFile(file) });
          continue;
        }
        const name = rest.slice(0, slash);
        const held = folders.get(name);
        folders.set(name, {
          updatedAt:
            held === undefined || file.updatedAt > held.updatedAt
              ? file.updatedAt
              : held.updatedAt,
          fileCount: (held?.fileCount ?? 0) + 1,
          sizeBytes: (held?.sizeBytes ?? 0) + file.sizeBytes,
        });
      }
      const order = (
        left: { name: string; updatedAt: string },
        right: { name: string; updatedAt: string },
      ) =>
        sort === "modified" && left.updatedAt !== right.updatedAt
          ? compareText(right.updatedAt, left.updatedAt)
          : compareText(left.name, right.name);
      const folderEntries: StepBridgeFilesListEntry[] = [...folders]
        .map(([name, summary]) => ({
          type: "folder" as const,
          name,
          path: `${prefix}${name}`,
          ...summary,
        }))
        .sort(order);
      const needle = q?.toLowerCase();
      const entries = [
        ...(kind === undefined ? folderEntries : []),
        ...files.sort(order),
      ].filter(
        (entry) =>
          (needle === undefined || entry.name.toLowerCase().includes(needle)) &&
          (kind === undefined ||
            (entry.type === "file" && entry.kind === kind)),
      );
      const rank = (type: "folder" | "file") => (type === "folder" ? 0 : 1);
      const afterCursor = (entry: StepBridgeFilesListEntry) => {
        if (after === undefined) return true;
        if (rank(entry.type) !== rank(after.type)) {
          return rank(entry.type) > rank(after.type);
        }
        if (sort === "modified" && entry.updatedAt !== after.updatedAt) {
          return entry.updatedAt < after.updatedAt;
        }
        return entry.name > after.name;
      };
      const remaining = entries.filter(afterCursor);
      const pageSize = limit ?? PROJECT_FILE_LIMITS.listPageSize;
      const items = remaining.slice(0, pageSize);
      const last = items.at(-1);
      return {
        items,
        nextAfter:
          remaining.length > pageSize && last !== undefined
            ? { type: last.type, name: last.name, updatedAt: last.updatedAt }
            : null,
      };
    },
    stat: (path) => {
      checkFilePath("stat", path);
      requireGrant("stat", "read", path);
      return toBridgeFile(found("stat", path));
    },
    read: (path) => {
      checkFilePath("read", path);
      requireGrant("read", "read", path);
      return found("read", path).data.slice();
    },
    write: ({ path, body, contentType, ifRevision }) => {
      checkFilePath("write", path);
      requireGrant("write", "write", path);
      const existing = stored.get(path);
      checkRevision("write", path, existing, ifRevision);
      if (
        existing !== undefined &&
        !filesGrantsCover(filesGrants, "overwrite", path)
      ) {
        throw refuse(
          `files.write was refused: a file already exists at ${JSON.stringify(path)}, and this write may only create new files`,
          FILES_ERROR_CODES.alreadyExists,
        );
      }
      return toBridgeFile(store(path, body.slice(), contentType));
    },
    move: ({ from, to }) => {
      checkFolderPath("move", from);
      checkFilePath("move", to);
      requireGrant("move", "delete", from);
      requireGrant("move", "write", to);
      if (from === to) return { moved: [] };
      if (from === "/" || isUnderFolder(to, from)) {
        throw refuse(
          `files.move was refused: cannot move ${JSON.stringify(from)} into ${JSON.stringify(to)}`,
          FILES_ERROR_CODES.invalidPath,
        );
      }
      const moving = sorted().filter((file) => isUnderFolder(file.path, from));
      if (moving.length === 0) {
        throw refuse(
          `files.move was refused: no file or folder at ${JSON.stringify(from)}`,
          FILES_ERROR_CODES.notFound,
        );
      }
      if (moving.length > PROJECT_FILE_LIMITS.maxFilesPerMove) {
        throw refuse(
          `files.move was refused: a move may take at most ${String(PROJECT_FILE_LIMITS.maxFilesPerMove)} files; this one takes more`,
          FILES_ERROR_CODES.moveTooLarge,
          PROJECT_FILE_LIMITS.maxFilesPerMove,
        );
      }
      const moves = moving.map((file) => ({
        file,
        to: `${to}${file.path.slice(from.length)}`,
      }));
      const taken = moves.find((move) => stored.has(move.to));
      if (taken !== undefined) {
        throw refuse(
          `files.move was refused: a file already exists at ${JSON.stringify(taken.to)}`,
          FILES_ERROR_CODES.alreadyExists,
        );
      }
      for (const move of moves) stored.delete(move.file.path);
      for (const move of moves) {
        stored.set(move.to, {
          ...move.file,
          path: move.to,
          name: nameOf(move.to),
        });
      }
      return {
        moved: moves.map((move) => ({
          id: move.file.id,
          from: move.file.path,
          to: move.to,
        })),
      };
    },
    delete: ({ paths, ifRevision }) => {
      const unique = [...new Set(paths)];
      for (const path of unique) {
        checkFilePath("delete", path);
        requireGrant("delete", "delete", path);
      }
      const [only] = unique;
      if (ifRevision !== undefined && only !== undefined) {
        checkRevision("delete", only, stored.get(only), ifRevision);
      }
      const deleted = unique.flatMap((path) => {
        const file = stored.get(path);
        if (file === undefined) return [];
        stored.delete(path);
        return [file];
      });
      return {
        deleted: deleted.map((file) => file.path),
        bytesFreed: deleted.reduce((sum, file) => sum + file.sizeBytes, 0),
      };
    },
  });

  return Object.freeze({
    ...client,
    files: () => sorted().map((file) => ({ ...file, data: file.data.slice() })),
    text: (path: string) => {
      const file = stored.get(path);
      return file === undefined ? null : decoder.decode(file.data);
    },
  });
}
