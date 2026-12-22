import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type {
  FilesListCursor,
  StepBridgeFilesDeleteRequest,
  StepBridgeFilesDeleteResponse,
  StepBridgeFilesListRequest,
  StepBridgeFilesMoveRequest,
  StepBridgeFilesMoveResponse,
  StepBridgeFilesPathRequest,
} from "@scarn/sdk/contracts/step-bridge";
import type {
  ProjectWorkLogger,
  TaskRunFilesApi,
  TaskRunWorkItemsApiResponse,
} from "../../../work/task-run/contracts/process-project-work-types";
import { formatCallDuration } from "../../../work/task-run/application/mcp-tool-step-observability";
import { relayToApi, type StepBridgeRelayResult } from "./step-bridge-relay";

/**
 * Answers a code step's `context.files` calls for one run (ADR 0037): each
 * call goes to the API's `/task-runs/:taskRunId/files-*` routes with the
 * run's claim token, which the step never sees. The API checks the step's
 * grants, the claiming user's permissions, the claim, the caps and the run's
 * call count; this only relays, with the API's status, `code` and `meta` on
 * a refusal (see `step-bridge-relay.ts`).
 *
 * The step's container can't be assumed to reach object storage, so the
 * bytes pass through the worker:
 *
 *   - `write` starts the upload first (so a refusal comes back before any
 *     bytes move), spools the body to a temp file outside the worktree
 *     while counting it, PUTs that file to the presigned URL with an exact
 *     `content-length` (S3 refuses chunked PUTs), records the upload and
 *     always removes the temp file;
 *   - `read` fetches the presigned GET and hands back its body as a stream.
 *
 * Neither holds a whole file in memory. The list cursor is opaque at the API
 * (base64url JSON) and an object on the bridge; this translates both ways.
 *
 * Every call logs one task-log line, e.g.
 * `files: write /reports/a.csv (1204 bytes) in 0.3s`.
 */

const LOG_SCOPE = "step";

export type FilesBridgeResult = StepBridgeRelayResult;

/** A read's bytes, or the refusal to relay. */
export type FilesBridgeReadResult =
  | { kind: "relay"; result: FilesBridgeResult }
  | {
      kind: "stream";
      body: ReadableStream<Uint8Array>;
      contentType: string;
      contentLength: number;
    };

export type FilesBridgeWriteRequest = {
  path: string;
  /** The body's `content-length`; the body must be exactly this long. */
  sizeBytes: number;
  contentType?: string | undefined;
  ifRevision?: number | undefined;
  /** The step's request body, read once. */
  body: AsyncIterable<Uint8Array>;
};

export type ObjectFetch = (url: string, init: RequestInit) => Promise<Response>;

export type FilesBridgeOptions = {
  taskRunId: string;
  claimToken: string;
  api: TaskRunFilesApi;
  logger?: ProjectWorkLogger | undefined;
  now?: (() => number) | undefined;
  /** Talks to object storage; defaults to `fetch`. */
  fetchObject?: ObjectFetch | undefined;
  /** Where write bodies are spooled; defaults to `os.tmpdir()`. */
  tempDir?: string | undefined;
};

type ApiFile = { file?: { contentType?: unknown; sizeBytes?: unknown } };

export class FilesBridge {
  private readonly taskRunId: string;
  private readonly claimToken: string;
  private readonly api: TaskRunFilesApi;
  private readonly logger: ProjectWorkLogger | undefined;
  private readonly now: () => number;
  private readonly fetchObject: ObjectFetch;
  private readonly tempDir: string;

  constructor(options: FilesBridgeOptions) {
    this.taskRunId = options.taskRunId;
    this.claimToken = options.claimToken;
    this.api = options.api;
    this.logger = options.logger;
    this.now = options.now ?? Date.now;
    this.fetchObject = options.fetchObject ?? ((url, init) => fetch(url, init));
    this.tempDir = options.tempDir ?? tmpdir();
  }

  async list(request: StepBridgeFilesListRequest): Promise<FilesBridgeResult> {
    const { after, ...rest } = request;
    const result = await this.forward(
      `list ${request.folder}`,
      () =>
        this.api.listTaskRunFiles({
          ...rest,
          ...(after === undefined ? {} : { after: encodeCursor(after) }),
          ...this.claim(),
        }),
      (body) =>
        `(${String((body as { items?: unknown[] }).items?.length ?? 0)} entries)`,
    );
    if (result.status !== 200) return result;
    const page = result.body as { items: unknown[]; nextAfter: unknown };
    return {
      status: 200,
      body: {
        items: page.items,
        nextAfter:
          typeof page.nextAfter === "string"
            ? decodeCursor(page.nextAfter)
            : null,
      },
    };
  }

  async stat(request: StepBridgeFilesPathRequest): Promise<FilesBridgeResult> {
    return await this.forward(
      `stat ${request.path}`,
      () => this.api.getTaskRunFile({ ...request, ...this.claim() }),
      () => "(found)",
    );
  }

  async move(request: StepBridgeFilesMoveRequest): Promise<FilesBridgeResult> {
    return await this.forward(
      `move ${request.from} to ${request.to}`,
      () => this.api.moveTaskRunFiles({ ...request, ...this.claim() }),
      (body) =>
        `(${String((body as StepBridgeFilesMoveResponse).moved.length)} moved)`,
    );
  }

  async delete(
    request: StepBridgeFilesDeleteRequest,
  ): Promise<FilesBridgeResult> {
    return await this.forward(
      `delete ${String(request.paths.length)} paths`,
      () => this.api.deleteTaskRunFiles({ ...request, ...this.claim() }),
      (body) =>
        `(${String((body as StepBridgeFilesDeleteResponse).deleted.length)} deleted)`,
    );
  }

  async read(
    request: StepBridgeFilesPathRequest,
    signal: AbortSignal,
  ): Promise<FilesBridgeReadResult> {
    const label = `files: read ${request.path}`;
    const startedAt = this.now();
    const located = await this.forward(
      `read ${request.path}`,
      () => this.api.getTaskRunFileDownloadUrl({ ...request, ...this.claim() }),
      () => "(located)",
      { quiet: true },
    );
    if (located.status !== 200) return { kind: "relay", result: located };
    const { url, file } = located.body as ApiFile & { url?: unknown };
    if (typeof url !== "string") {
      return this.readFailed(label, startedAt, "storage can't presign");
    }
    let response: Response;
    try {
      response = await this.fetchObject(url, { method: "GET", signal });
    } catch {
      return this.readFailed(label, startedAt, "storage unreachable");
    }
    if (!response.ok || response.body === null) {
      await response.body?.cancel().catch(() => undefined);
      return this.readFailed(
        label,
        startedAt,
        `storage answered HTTP ${String(response.status)}`,
      );
    }
    const contentLength = Number(
      response.headers.get("content-length") ?? file?.sizeBytes,
    );
    this.log(
      `${label} (${String(contentLength)} bytes) in ${this.elapsed(startedAt)}`,
    );
    return {
      kind: "stream",
      body: response.body,
      contentType:
        typeof file?.contentType === "string"
          ? file.contentType
          : (response.headers.get("content-type") ??
            "application/octet-stream"),
      contentLength,
    };
  }

  /**
   * Writes the file: starts the upload (its refusal is relayed before the
   * body is read), spools and counts the body, PUTs it and records it.
   */
  async write(request: FilesBridgeWriteRequest): Promise<FilesBridgeResult> {
    const label = `files: write ${request.path}`;
    const startedAt = this.now();
    const started = await this.forward(
      `write ${request.path}`,
      () =>
        this.api.createTaskRunFileUpload({
          path: request.path,
          sizeBytes: request.sizeBytes,
          ...(request.contentType === undefined
            ? {}
            : { contentType: request.contentType }),
          ...(request.ifRevision === undefined
            ? {}
            : { ifRevision: request.ifRevision }),
          ...this.claim(),
        }),
      () => "(started)",
      { quiet: true },
    );
    if (started.status !== 200) return started;
    const { uploadId, uploadUrl } = started.body as {
      uploadId: string;
      uploadUrl: string;
    };

    const dir = await mkdtemp(path.join(this.tempDir, "scarn-files-"));
    try {
      const spooled = path.join(dir, "body");
      const received = await spool(request.body, spooled, request.sizeBytes);
      if (received !== request.sizeBytes) {
        this.log(`${label} failed in ${this.elapsed(startedAt)} (body cut)`);
        return {
          status: 400,
          body: {
            error: `The request body was ${received > request.sizeBytes ? "longer" : "shorter"} than its content-length of ${String(request.sizeBytes)} bytes`,
          },
        };
      }
      const put = await this.put(uploadUrl, spooled, request);
      if (put !== null) {
        this.log(`${label} failed in ${this.elapsed(startedAt)} (${put})`);
        return {
          status: 502,
          body: { error: `The worker couldn't store the file: ${put}` },
        };
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }

    return await relayToApi({
      label,
      call: () =>
        this.api.recordTaskRunFileUpload({
          uploadId,
          sizeBytes: request.sizeBytes,
          ...this.claim(),
        }),
      describe: () => `(${String(request.sizeBytes)} bytes)`,
      log: (message) => {
        this.log(message);
      },
      now: sinceStart(startedAt, this.now),
    });
  }

  /** PUTs the spooled file with an exact length; `null` when it is stored. */
  private async put(
    uploadUrl: string,
    file: string,
    request: FilesBridgeWriteRequest,
  ): Promise<string | null> {
    let response: Response;
    try {
      response = await this.fetchObject(uploadUrl, {
        method: "PUT",
        body: Bun.file(file).stream(),
        headers: {
          "content-length": String(request.sizeBytes),
          ...(request.contentType === undefined
            ? {}
            : { "content-type": request.contentType }),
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

  private readFailed(
    label: string,
    startedAt: number,
    reason: string,
  ): FilesBridgeReadResult {
    this.log(`${label} failed in ${this.elapsed(startedAt)} (${reason})`);
    return {
      kind: "relay",
      result: {
        status: 502,
        body: { error: `The worker couldn't fetch the file: ${reason}` },
      },
    };
  }

  private claim() {
    return { taskRunId: this.taskRunId, claimToken: this.claimToken };
  }

  private log(message: string) {
    this.logger?.log(LOG_SCOPE, message, { taskRunId: this.taskRunId });
  }

  private elapsed(startedAt: number): string {
    return formatCallDuration(this.now() - startedAt);
  }

  /**
   * Relays one API call. A `quiet` call logs only a refusal: its success is
   * one step of a read or write, which logs its own line at the end.
   */
  private async forward(
    label: string,
    call: () => Promise<TaskRunWorkItemsApiResponse>,
    describe: (body: object) => string,
    options: { quiet?: boolean } = {},
  ): Promise<FilesBridgeResult> {
    let line = "";
    const result = await relayToApi({
      label: `files: ${label}`,
      call,
      describe,
      log: (message) => {
        line = message;
      },
      now: this.now,
    });
    if (result.status !== 200 || !options.quiet) this.log(line);
    return result;
  }
}

/**
 * Writes `body` to `file` and returns the bytes seen: it stops reading once
 * past `limit`, and a body that breaks off counts as short. A failure to
 * write the file throws.
 */
async function spool(
  body: AsyncIterable<Uint8Array>,
  file: string,
  limit: number,
): Promise<number> {
  let received = 0;
  async function* counted() {
    try {
      for await (const chunk of body) {
        received += chunk.byteLength;
        if (received > limit) return;
        yield chunk;
      }
    } catch {
      received = Math.min(received, limit - 1);
    }
  }
  await pipeline(counted(), createWriteStream(file));
  return received;
}

/** A clock whose first reading is `startedAt`, so a relay times the whole call. */
function sinceStart(startedAt: number, now: () => number): () => number {
  let first = true;
  return () => {
    if (!first) return now();
    first = false;
    return startedAt;
  };
}

function encodeCursor(cursor: FilesListCursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString("base64url");
}

function decodeCursor(value: string): FilesListCursor | null {
  try {
    return JSON.parse(
      Buffer.from(value, "base64url").toString("utf8"),
    ) as FilesListCursor;
  } catch {
    return null;
  }
}
