import type { IncomingMessage, ServerResponse } from "node:http";
import { pipeline } from "node:stream/promises";
import {
  STEP_BRIDGE_FILES_IF_REVISION_HEADER,
  STEP_BRIDGE_FILES_PATH_HEADER,
  stepBridgeFilesPathRequestSchema,
} from "@scarn/sdk/contracts/step-bridge";
import {
  FILES_ERROR_CODES,
  PROJECT_FILE_LIMITS,
} from "@scarn/sdk/definitions/steps/files-limits";
import type { FilesBridge } from "../application/files-bridge";
import {
  parseJson,
  readBody,
  respondError,
  respondJson,
} from "./step-bridge-http";

/**
 * The step bridge's byte-carrying Files routes, which don't fit the JSON
 * route table:
 *
 *   - `POST /files/write` takes the file as the raw body. It needs a
 *     `content-length` (411 without one, so a chunked body is refused) of at
 *     most {@link MAX_FILES_WRITE_BYTES} (413, checked before any byte is
 *     read) and the path in `x-scarn-file-path`; the body streams to
 *     {@link FilesBridge.write} and is never held in memory whole.
 *   - `POST /files/read` takes `{ path }` and streams the file back with its
 *     `content-type` and `content-length`. A client that disconnects aborts
 *     the download.
 *
 * Any refusal answers before the body is read, then drains it so the
 * answer reaches the client.
 */

/** The largest file a code step may write: the API's own cap. */
export const MAX_FILES_WRITE_BYTES = PROJECT_FILE_LIMITS.maxFileSizeBytes;
const MAX_FILES_READ_REQUEST_BYTES = 64 * 1024;
export const NO_FILES = "This worker has no Scarn API to send file calls to";

export async function handleFilesWrite(
  req: IncomingMessage,
  res: ServerResponse,
  files: FilesBridge | undefined,
): Promise<void> {
  const refuse = (status: number, body: object) => {
    respondJson(res, status, body);
    req.resume();
  };
  if (files === undefined) {
    refuse(502, { error: NO_FILES });
    return;
  }
  const declared = req.headers["content-length"];
  if (declared === undefined || !/^\d+$/.test(declared)) {
    refuse(411, {
      error: "A file write needs a content-length; chunked bodies are refused",
    });
    return;
  }
  const sizeBytes = Number(declared);
  if (sizeBytes > MAX_FILES_WRITE_BYTES) {
    refuse(413, {
      error: `A file may be at most ${String(MAX_FILES_WRITE_BYTES)} bytes; this one is ${String(sizeBytes)}`,
      code: FILES_ERROR_CODES.fileTooLarge,
      meta: { limit: MAX_FILES_WRITE_BYTES, sizeBytes },
    });
    return;
  }
  const path = decodePathHeader(req.headers[STEP_BRIDGE_FILES_PATH_HEADER]);
  if (path === null) {
    refuse(400, {
      error: `A file write needs its path, URI-encoded, in ${STEP_BRIDGE_FILES_PATH_HEADER}`,
    });
    return;
  }
  const ifRevision = req.headers[STEP_BRIDGE_FILES_IF_REVISION_HEADER];
  if (ifRevision !== undefined && !/^\d+$/.test(String(ifRevision))) {
    refuse(400, {
      error: `${STEP_BRIDGE_FILES_IF_REVISION_HEADER} must be a whole number, 0 or more`,
    });
    return;
  }
  const contentType = req.headers["content-type"]?.trim();
  const result = await files.write({
    path,
    sizeBytes,
    contentType: contentType === "" ? undefined : contentType,
    ifRevision: ifRevision === undefined ? undefined : Number(ifRevision),
    body: req,
  });
  if (!req.readableEnded) req.resume();
  respondJson(res, result.status, result.body);
}

export async function handleFilesRead(
  req: IncomingMessage,
  res: ServerResponse,
  files: FilesBridge | undefined,
): Promise<void> {
  const body = await readBody(req, MAX_FILES_READ_REQUEST_BYTES);
  if (body === null) {
    respondError(
      res,
      413,
      `Request body is over ${String(MAX_FILES_READ_REQUEST_BYTES)} bytes`,
    );
    return;
  }
  if (files === undefined) {
    respondError(res, 502, NO_FILES);
    return;
  }
  const parsed = stepBridgeFilesPathRequestSchema.safeParse(parseJson(body));
  if (!parsed.success) {
    respondError(res, 400, "Request body is not a valid file read");
    return;
  }
  const disconnected = new AbortController();
  res.once("close", () => {
    if (!res.writableFinished) disconnected.abort();
  });
  const result = await files.read(parsed.data, disconnected.signal);
  if (result.kind === "relay") {
    respondJson(res, result.result.status, result.result.body);
    return;
  }
  if (res.destroyed) {
    await result.body.cancel().catch(() => undefined);
    return;
  }
  res.writeHead(200, {
    "Content-Type": result.contentType,
    ...(Number.isFinite(result.contentLength)
      ? { "Content-Length": result.contentLength }
      : {}),
  });
  try {
    await pipeline(result.body, res);
  } catch {
    res.destroy();
  }
}

function decodePathHeader(value: string | string[] | undefined): string | null {
  if (typeof value !== "string") return null;
  let path: string;
  try {
    path = decodeURIComponent(value);
  } catch {
    return null;
  }
  return stepBridgeFilesPathRequestSchema.safeParse({ path }).success
    ? path
    : null;
}
