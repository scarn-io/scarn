import type {
  HttpConnectionContract,
  HttpConnectionToolResultContract,
  SaveHttpConnectionInput,
} from "@scarn/api/frontend-contracts";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import {
  apiErrorCode,
  apiErrorMeta,
  parseApiError,
} from "@/app/_lib/api-error";

/**
 * Browser calls for custom HTTP connections (ADR 0040): saving the
 * definition and key, and trying one operation through the relay.
 */

const httpConnection = (projectId: string, name: string) =>
  getBrowserScarnApiClient().api.projects({ projectId })["http-connections"]({
    name,
  });

export type HttpSaveResult =
  | { ok: true; connection: HttpConnectionContract }
  | { ok: false; message: string; problems: string[] };

const problemsOf = (
  // eslint-disable-next-line local/no-unknown-parameter-type
  error: unknown,
): string[] => {
  const problems = apiErrorMeta(error)?.["problems"];
  return Array.isArray(problems)
    ? problems.filter((item): item is string => typeof item === "string")
    : [];
};

const saveErrorMessage = (
  // eslint-disable-next-line local/no-unknown-parameter-type
  error: unknown,
  name: string,
): string => {
  switch (apiErrorCode(error)) {
    case "MANAGED_CONNECTION_RESOURCE_INVALID":
      return "The base URL must be a public https URL without a query, fragment or credentials.";
    case "MANAGED_CONNECTION_KEY_HEADERS_INVALID":
      return "Every {placeholder} in a header or query key must name a field, and each one can appear once.";
    case "MANAGED_CONNECTION_OPERATIONS_INVALID":
      return "Some operations can't be saved. Fix them and save again.";
    case "MANAGED_CONNECTION_SECRET_MISSING":
      return `${parseApiError(error, "A chosen secret no longer exists")}. Pick another secret or paste the value again.`;
    case "MANAGED_CONNECTION_EXISTS":
      return parseApiError(error, `A connection named ${name} already exists.`);
    case "MANAGED_CONNECTION_OAUTH_INVALID":
      return parseApiError(error, "The OAuth settings are invalid.");
    case "MANAGED_CONNECTION_STATE_CONFLICT":
      return parseApiError(
        error,
        "Disconnect this connection before changing its base URL or OAuth settings.",
      );
    default:
      return parseApiError(error, `Couldn't save the ${name} connection.`);
  }
};

export const saveHttpConnection = async (
  projectId: string,
  name: string,
  body: SaveHttpConnectionInput,
): Promise<HttpSaveResult> => {
  const { data, error } = await httpConnection(projectId, name).put(body);
  if (error) {
    return {
      ok: false,
      message: saveErrorMessage(error, name),
      problems: problemsOf(error),
    };
  }
  return { ok: true, connection: data };
};

/**
 * Starts signing an OAuth HTTP connection in (or reconnecting it); returns
 * the provider's authorization URL to open in the same browser session.
 */
export const connectHttpConnection = async (
  projectId: string,
  name: string,
): Promise<{ connectionId: string; authorizationUrl: string }> => {
  const { data, error } = await httpConnection(projectId, name).connect.post();
  if (error) {
    throw new Error(
      parseApiError(error, `Couldn't start signing ${name} in. Try again.`),
    );
  }
  return data;
};

export type HttpTryResult =
  | { ok: true; result: HttpConnectionToolResultContract }
  | { ok: false; message: string };

export const callHttpConnectionTool = async (
  projectId: string,
  name: string,
  tool: string,
  input: Record<string, unknown>,
): Promise<HttpTryResult> => {
  const { data, error } = await httpConnection(projectId, name).call.post({
    tool,
    input,
  });
  if (error) {
    const code = apiErrorCode(error);
    return {
      ok: false,
      message:
        code === "MANAGED_CONNECTION_NOT_READY"
          ? `${name} isn't ready. Save its key, then try again.`
          : parseApiError(error, `Couldn't call ${tool}. Try again.`),
    };
  }
  return { ok: true, result: data };
};

export type OpenApiFetchResult =
  { ok: true; text: string; url: string } | { ok: false; message: string };

/** Reads an OpenAPI spec at a public https URL through Scarn (no CORS limits). */
export const fetchOpenApiSpecText = async (
  projectId: string,
  url: string,
): Promise<OpenApiFetchResult> => {
  const { data, error } = await getBrowserScarnApiClient()
    .api.projects({ projectId })
    ["http-connections"]["openapi-fetch"].post({ url });
  if (error) {
    return {
      ok: false,
      message: parseApiError(error, `Couldn't fetch ${url}. Try again.`),
    };
  }
  return { ok: true, text: data.text, url: data.url };
};

/** A tool result's content as text: text items as they are, anything else as JSON. */
export const httpToolResultText = (
  result: HttpConnectionToolResultContract,
): string =>
  result.content
    .map((item) =>
      item["type"] === "text" && typeof item["text"] === "string"
        ? item["text"]
        : JSON.stringify(item, null, 2),
    )
    .join("\n");
