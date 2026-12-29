/**
 * The step-bridge transport behind the real `context.files`: one POST per
 * call to the worker's per-run bridge (`contracts/step-bridge.ts`), with
 * the run's token, turning refusals into `FilesError`s.
 */
import { prettifyError, type ZodType } from "zod";
import {
  STEP_BRIDGE_FILES_DELETE_PATH,
  STEP_BRIDGE_FILES_IF_REVISION_HEADER,
  STEP_BRIDGE_FILES_LIST_PATH,
  STEP_BRIDGE_FILES_METHOD,
  STEP_BRIDGE_FILES_MOVE_PATH,
  STEP_BRIDGE_FILES_PATH_HEADER,
  STEP_BRIDGE_FILES_READ_PATH,
  STEP_BRIDGE_FILES_STAT_PATH,
  STEP_BRIDGE_FILES_WRITE_PATH,
  STEP_BRIDGE_TOKEN_ENV,
  STEP_BRIDGE_URL_ENV,
  stepBridgeFilesDeleteResponseSchema,
  stepBridgeFilesErrorResponseSchema,
  stepBridgeFilesListResponseSchema,
  stepBridgeFilesMoveResponseSchema,
  stepBridgeProjectFileSchema,
  type StepBridgeFilesErrorResponse,
} from "../contracts/step-bridge";
import type { FilesBackend } from "./code-step-files-client";
import {
  FILES_INVALID_ARGUMENTS,
  FILES_UNAVAILABLE,
  FilesError,
} from "./files-errors";
import { FILES_ERROR_CODES } from "./files-limits";

export type FilesBridgeFetch = (
  url: string,
  init: RequestInit,
) => Promise<Response>;

export type CodeStepFilesClientOptions = {
  /** Where the bridge env vars are read from; defaults to `process.env`. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly fetch?: FilesBridgeFetch;
};

type BridgeEndpoint = { readonly baseUrl: string; readonly token: string };

const metaNumber = (
  meta: StepBridgeFilesErrorResponse["meta"],
  name: "current" | "limit",
): number | undefined => {
  const value = meta?.[name];
  return typeof value === "number" ? value : undefined;
};

/** The `FilesError` for a non-200 bridge response, keeping the API's code and limits. */
async function bridgeError(
  method: string,
  response: Response,
): Promise<FilesError> {
  const text = await response.text().catch(() => "");
  let body: StepBridgeFilesErrorResponse = { error: text };
  try {
    const parsed = stepBridgeFilesErrorResponseSchema.safeParse(
      JSON.parse(text),
    );
    if (parsed.success) body = parsed.data;
  } catch {
    // Not JSON: keep the raw text as the detail.
  }
  const status = response.status;
  const code =
    body.code ??
    (status === 413
      ? FILES_ERROR_CODES.fileTooLarge
      : status === 400 || status === 422
        ? FILES_INVALID_ARGUMENTS
        : status === 404
          ? FILES_ERROR_CODES.notFound
          : FILES_UNAVAILABLE);
  const detail = body.message || body.error;
  const reason =
    body.code === undefined && status === 401
      ? "the step bridge rejected this run's token"
      : body.code === undefined && status === 413
        ? "the file is too large for the step bridge"
        : detail || `the step bridge answered HTTP ${String(status)}`;
  const current = metaNumber(body.meta, "current");
  const limit = metaNumber(body.meta, "limit");
  return new FilesError(`files.${method} was refused: ${reason}`, code, {
    ...(current !== undefined ? { current } : {}),
    ...(limit !== undefined ? { limit } : {}),
  });
}

/** The `FilesBackend` that sends each call through the step bridge. */
export function filesBridgeBackend(
  options: CodeStepFilesClientOptions,
): FilesBackend {
  let endpoint: BridgeEndpoint | undefined;
  const resolveEndpoint = (method: string): BridgeEndpoint => {
    if (endpoint !== undefined) return endpoint;
    const env =
      options.env ??
      (
        globalThis as {
          process?: { env?: Readonly<Record<string, string | undefined>> };
        }
      ).process?.env ??
      {};
    const url = env[STEP_BRIDGE_URL_ENV]?.trim();
    const token = env[STEP_BRIDGE_TOKEN_ENV]?.trim();
    if (!url || !token) {
      throw new FilesError(
        `files.${method} can't be called: ${STEP_BRIDGE_URL_ENV} and ${STEP_BRIDGE_TOKEN_ENV} aren't set, so this code isn't running inside a Scarn run. In a unit test, pass createFakeFiles(...) from @scarn/sdk/testing as context.files.`,
        FILES_UNAVAILABLE,
      );
    }
    endpoint = { baseUrl: url.replace(/\/+$/, ""), token };
    return endpoint;
  };
  const doFetch: FilesBridgeFetch =
    options.fetch ?? ((url, init) => fetch(url, init));

  const send = async (
    method: string,
    path: string,
    headers: Record<string, string>,
    body: BodyInit,
  ): Promise<Response> => {
    const { baseUrl, token } = resolveEndpoint(method);
    let response: Response;
    try {
      response = await doFetch(`${baseUrl}${path}`, {
        method: STEP_BRIDGE_FILES_METHOD,
        headers: { authorization: `Bearer ${token}`, ...headers },
        body,
      });
    } catch (error) {
      throw new FilesError(
        `files.${method}: couldn't reach the step bridge: ${error instanceof Error ? error.message : String(error)}`,
        FILES_UNAVAILABLE,
      );
    }
    if (response.status !== 200) throw await bridgeError(method, response);
    return response;
  };

  const parseJson = async <T>(
    method: string,
    response: Response,
    schema: ZodType<T>,
  ): Promise<T> => {
    const json: unknown = await response.json().catch(() => undefined);
    const parsed = schema.safeParse(json);
    if (!parsed.success) {
      throw new FilesError(
        `files.${method}: the step bridge sent a response this SDK doesn't understand:\n${prettifyError(parsed.error)}`,
        FILES_UNAVAILABLE,
      );
    }
    return parsed.data;
  };

  const post = async <T>(
    method: string,
    path: string,
    body: object,
    schema: ZodType<T>,
  ): Promise<T> =>
    await parseJson(
      method,
      await send(
        method,
        path,
        { "content-type": "application/json" },
        JSON.stringify(body),
      ),
      schema,
    );

  return {
    list: (request) =>
      post(
        "list",
        STEP_BRIDGE_FILES_LIST_PATH,
        request,
        stepBridgeFilesListResponseSchema,
      ),
    stat: (path) =>
      post(
        "stat",
        STEP_BRIDGE_FILES_STAT_PATH,
        { path },
        stepBridgeProjectFileSchema,
      ),
    read: async (path) => {
      const response = await send(
        "read",
        STEP_BRIDGE_FILES_READ_PATH,
        { "content-type": "application/json" },
        JSON.stringify({ path }),
      );
      try {
        return new Uint8Array(await response.arrayBuffer());
      } catch (error) {
        throw new FilesError(
          `files.read: the step bridge's response was cut off: ${error instanceof Error ? error.message : String(error)}`,
          FILES_UNAVAILABLE,
        );
      }
    },
    write: async ({ path, body, contentType, ifRevision }) =>
      await parseJson(
        "write",
        await send(
          "write",
          STEP_BRIDGE_FILES_WRITE_PATH,
          {
            ...(contentType !== undefined
              ? { "content-type": contentType }
              : {}),
            [STEP_BRIDGE_FILES_PATH_HEADER]: encodeURIComponent(path),
            ...(ifRevision !== undefined
              ? { [STEP_BRIDGE_FILES_IF_REVISION_HEADER]: String(ifRevision) }
              : {}),
          },
          body,
        ),
        stepBridgeProjectFileSchema,
      ),
    move: (request) =>
      post(
        "move",
        STEP_BRIDGE_FILES_MOVE_PATH,
        request,
        stepBridgeFilesMoveResponseSchema,
      ),
    delete: (request) =>
      post(
        "delete",
        STEP_BRIDGE_FILES_DELETE_PATH,
        request,
        stepBridgeFilesDeleteResponseSchema,
      ),
  };
}
