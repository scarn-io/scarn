import type {
  AnyJsonObject,
  AnyJsonValue,
} from "@scarn/core/common/contracts/json";
import {
  httpOperationPathProblems,
  httpPathParamNames,
  type HttpOperation,
} from "@scarn/sdk/connectors";

/**
 * Builds the plain HTTP request an HTTP connection's tool call sends
 * (ADR 0040, decision 8). Every request stays under the connection's
 * `baseUrl`: path parameters are percent-encoded and may not hold slashes
 * or dot segments, a generic request's path may not hold `..`, `//`,
 * encoded separators or an absolute URL, and the filled URL is checked to
 * resolve to exactly the path that was built. The connection's auth headers
 * and query keys are set last, so nothing the agent passes overrides them.
 */

export type HttpCallRequest = {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string | null;
};

export type HttpConnectionAuth = {
  headers: Readonly<Record<string, string>>;
  query: Readonly<Record<string, string>>;
  /** Non-secret headers the API always needs; they win over the agent's, the auth headers over them. */
  fixedHeaders?: Readonly<Record<string, string>>;
};

export type HttpRequestBuild =
  { ok: true; request: HttpCallRequest } | { ok: false; message: string };

type Args = Readonly<AnyJsonObject>;

const ENCODED_SEPARATOR_PATTERN = /%(?:2f|5c|2e)/iu;

const refused = (message: string): HttpRequestBuild => ({
  ok: false,
  message,
});

const scalarText = (value: AnyJsonValue | undefined): string | null => {
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return String(value);
  return null;
};

const fillPath = (
  template: string,
  args: Args,
): { ok: true; path: string } | { ok: false; message: string } => {
  let path = template;
  for (const name of httpPathParamNames(template)) {
    const value = scalarText(args[name]);
    if (value === null || value === "") {
      return { ok: false, message: `${name}: must be a non-empty value` };
    }
    if (
      value === "." ||
      value === ".." ||
      value.includes("/") ||
      value.includes("\\")
    ) {
      return {
        ok: false,
        message: `${name}: must not contain "/", "\\" or be a dot segment`,
      };
    }
    path = path.replace(`{${name}}`, encodeURIComponent(value));
  }
  return { ok: true, path };
};

const appendQuery = (
  search: URLSearchParams,
  name: string,
  value: AnyJsonValue | undefined,
) => {
  if (value === undefined || value === null) return;
  if (Array.isArray(value)) {
    for (const item of value) appendQuery(search, name, item);
    return;
  }
  search.append(name, scalarText(value) ?? JSON.stringify(value));
};

/** `baseUrl` plus `path`, or null when the result would leave `baseUrl`'s path. */
const joinUnderBase = (baseUrl: string, path: string): URL | null => {
  const base = new URL(baseUrl);
  const basePath = base.pathname.replace(/\/+$/u, "");
  let url: URL;
  try {
    url = new URL(`${base.origin}${basePath}${path}`);
  } catch {
    return null;
  }
  if (url.origin !== base.origin) return null;
  if (url.pathname !== `${basePath}${path}`) return null;
  if (url.search !== "" || url.hash !== "") return null;
  return url;
};

const finish = (
  method: string,
  url: URL,
  query: Args,
  agentHeaders: Readonly<Record<string, string>>,
  body: AnyJsonValue | undefined,
  auth: HttpConnectionAuth,
): HttpRequestBuild => {
  for (const [name, value] of Object.entries(query)) {
    if (Object.hasOwn(auth.query, name)) continue;
    appendQuery(url.searchParams, name, value);
  }
  for (const [name, value] of Object.entries(auth.query)) {
    url.searchParams.set(name, value);
  }
  const headers = new Headers({ accept: "application/json" });
  for (const [name, value] of Object.entries(agentHeaders)) {
    try {
      headers.set(name, value);
    } catch {
      return refused(`${name}: not a valid header value`);
    }
  }
  if (body !== undefined) headers.set("content-type", "application/json");
  for (const [name, value] of Object.entries(auth.fixedHeaders ?? {})) {
    headers.set(name, value);
  }
  for (const [name, value] of Object.entries(auth.headers)) {
    headers.set(name, value);
  }
  return {
    ok: true,
    request: {
      method,
      url: url.toString(),
      headers: Object.fromEntries(headers.entries()),
      body: body === undefined ? null : JSON.stringify(body),
    },
  };
};

/** The request one call of `operation` sends, from the tool's flat arguments. */
export const buildOperationRequest = (
  baseUrl: string,
  operation: HttpOperation,
  args: Args,
  auth: HttpConnectionAuth,
): HttpRequestBuild => {
  const filled = fillPath(operation.path, args);
  if (!filled.ok) return refused(filled.message);
  const url = joinUnderBase(baseUrl, filled.path);
  if (url === null) {
    return refused("the filled path must stay under the connection's baseUrl");
  }
  const params = operation.params ?? {};
  const query: AnyJsonObject = {};
  for (const name of Object.keys(params.query ?? {})) {
    if (args[name] !== undefined) query[name] = args[name];
  }
  const headers: Record<string, string> = {};
  for (const name of Object.keys(params.header ?? {})) {
    const value = args[name];
    if (value === undefined || value === null) continue;
    headers[name] = scalarText(value) ?? JSON.stringify(value);
  }
  const body = operation.body === undefined ? undefined : args["body"];
  return finish(operation.method, url, query, headers, body, auth);
};

/** Problems with a generic `http_request` path; empty when it may be sent. */
export const genericPathProblems = (path: string): string[] => {
  if (/^[a-z][a-z0-9+.-]*:/iu.test(path) || path.startsWith("//")) {
    return ["path must be relative to the connection's baseUrl, not a URL"];
  }
  if (path.includes("?") || path.includes("#")) {
    return ["path must not hold a query string or fragment; pass query"];
  }
  if (path.includes("{") || path.includes("}")) {
    return ['path must not contain "{" or "}"'];
  }
  if (ENCODED_SEPARATOR_PATTERN.test(path)) {
    return ["path must not contain encoded slashes or dots (%2F, %5C, %2E)"];
  }
  return httpOperationPathProblems(path);
};

/** The request a generic `http_request` call sends. */
export const buildGenericRequest = (
  baseUrl: string,
  input: { method: string; path: string; query?: Args; body?: AnyJsonValue },
  auth: HttpConnectionAuth,
): HttpRequestBuild => {
  const problems = genericPathProblems(input.path);
  if (problems.length > 0) return refused(problems.join("; "));
  const url = joinUnderBase(baseUrl, input.path);
  if (url === null) {
    return refused("the path must stay under the connection's baseUrl");
  }
  return finish(
    input.method,
    url,
    input.query ?? {},
    {},
    input.method === "GET" ? undefined : input.body,
    auth,
  );
};
