/**
 * The OpenAPI importer's `servers` choice (decisions 8 and 24) and sign-in
 * suggestions from `securitySchemes` (decision 23).
 */
import type {
  JsonObject,
  JsonValue,
} from "../contracts/pipeline-document/json";
import { normalizeHttpBaseUrl } from "./http-urls";
import { isJsonRecord } from "./openapi-refs";
import type {
  OpenApiAuthHint,
  OpenApiDroppedItem,
  OpenApiImportOptions,
} from "./openapi-types";

type Json = JsonObject;

/** Each server's URL with its `{variables}` filled from their defaults. */
export function openApiServerUrls(
  servers: JsonValue | undefined,
  specUrl: string | undefined,
): string[] {
  if (!Array.isArray(servers)) return [];
  return servers.filter(isJsonRecord).flatMap((server) => {
    if (typeof server["url"] !== "string") return [];
    const variables = isJsonRecord(server["variables"])
      ? server["variables"]
      : {};
    const filled = server["url"].replace(
      /\{([^{}]*)\}/gu,
      (match, name: string) => {
        const variable = variables[name];
        return isJsonRecord(variable) && typeof variable["default"] === "string"
          ? variable["default"]
          : match;
      },
    );
    return [absoluteUrl(filled, specUrl)];
  });
}

function absoluteUrl(url: string, specUrl: string | undefined): string {
  if (specUrl === undefined || /^[a-z][a-z0-9+.-]*:/iu.test(url)) return url;
  try {
    return new URL(url, specUrl).toString();
  } catch {
    return url;
  }
}

export type ServerChoice =
  | { readonly ok: true; readonly baseUrl: string }
  | { readonly ok: false; readonly message: string };

/**
 * The server to use as `baseUrl`: the one `options.server` names (an index,
 * a listed URL, or any https URL), else the first public https server.
 * Every other listed server is reported as dropped.
 */
export function chooseOpenApiServer(
  servers: readonly string[],
  options: OpenApiImportOptions,
  dropped: OpenApiDroppedItem[],
): ServerChoice {
  const wanted = options.server;
  let chosen: string | undefined;
  if (typeof wanted === "number") {
    chosen = servers[wanted];
    if (chosen === undefined) {
      return {
        ok: false,
        message: `There is no server ${String(wanted)}; the spec lists ${String(servers.length)}: ${servers.join(", ") || "none"}`,
      };
    }
  } else if (typeof wanted === "string") {
    chosen = wanted;
  } else {
    chosen = servers.find((url) => normalizeHttpBaseUrl(url) !== null);
  }
  const baseUrl = chosen === undefined ? null : normalizeHttpBaseUrl(chosen);
  if (baseUrl === null) {
    return {
      ok: false,
      message:
        chosen === undefined
          ? `The spec lists no public https server${servers.length === 0 ? "" : ` (it lists ${servers.join(", ")})`}; pass the API's base URL as the server`
          : `The server "${chosen}" isn't a public https URL with no query string, fragment or credentials; pass another`,
    };
  }
  for (const url of servers) {
    if (url !== chosen) {
      dropped.push({
        kind: "server",
        at: url,
        reason: `a connection has one base URL; using ${baseUrl}`,
      });
    }
  }
  return { ok: true, baseUrl };
}

const USABLE_FIRST: Record<OpenApiAuthHint["type"], number> = {
  apiKey: 0,
  bearer: 0,
  basic: 1,
  oauth2: 2,
  other: 3,
};

/** Sign-in suggestions, the ones a connection can use as-is first. */
export function openApiAuthHints(
  securitySchemes: Json,
  resolve: (value: JsonValue | undefined) => Json | undefined,
): OpenApiAuthHint[] {
  const hints = Object.entries(securitySchemes).flatMap(([scheme, value]) => {
    const resolved = resolve(value);
    return resolved === undefined ? [] : [authHint(scheme, resolved)];
  });
  return hints
    .map((hint, index) => ({ hint, index }))
    .sort(
      (a, b) =>
        USABLE_FIRST[a.hint.type] - USABLE_FIRST[b.hint.type] ||
        a.index - b.index,
    )
    .map(({ hint }) => hint);
}

function authHint(scheme: string, value: Json): OpenApiAuthHint {
  const type = value["type"];
  const name = typeof value["name"] === "string" ? value["name"] : "";
  const httpScheme =
    typeof value["scheme"] === "string" ? value["scheme"].toLowerCase() : "";
  if (type === "apiKey" && value["in"] === "header" && name !== "") {
    return {
      scheme,
      type: "apiKey",
      description: `API key in the ${name} header`,
      headers: { [name]: "{key}" },
      field: "key",
    };
  }
  if (type === "apiKey" && value["in"] === "query" && name !== "") {
    return {
      scheme,
      type: "apiKey",
      description: `API key in the ${name} query parameter (the provider may log it)`,
      query: { [name]: "{key}" },
      field: "key",
    };
  }
  if (type === "apiKey") {
    return {
      scheme,
      type: "other",
      description: `API key in a ${JSON.stringify(value["in"] ?? null)} isn't supported; only headers and query parameters are`,
    };
  }
  if (type === "http" && httpScheme === "bearer") {
    return {
      scheme,
      type: "bearer",
      description: "Bearer token in the Authorization header",
      headers: { Authorization: "Bearer {token}" },
      field: "token",
    };
  }
  if (type === "http" && httpScheme === "basic") {
    return {
      scheme,
      type: "basic",
      description:
        'HTTP basic: store base64("user:password") as a secret and send it with headers { Authorization: "Basic {credentials}" }',
    };
  }
  if (type === "oauth2") {
    const oauth2 = oauth2Flows(value["flows"]);
    return {
      scheme,
      type: "oauth2",
      description:
        oauth2.authorizationUrl !== undefined && oauth2.tokenUrl !== undefined
          ? "OAuth 2 authorization code: register Scarn as a client with the provider and sign in"
          : "OAuth 2 without an authorization code flow isn't supported; only authorizationCode with an authorization and token URL is",
      oauth2,
    };
  }
  return {
    scheme,
    type: "other",
    description: `${typeof type === "string" ? type : "unknown"}${httpScheme === "" ? "" : ` ${httpScheme}`} sign-in isn't supported`,
  };
}

function oauth2Flows(
  flows: JsonValue | undefined,
): NonNullable<OpenApiAuthHint["oauth2"]> {
  const all = isJsonRecord(flows) ? flows : {};
  const code = all["authorizationCode"];
  const scopes = new Set<string>();
  const chosen = isJsonRecord(code) ? [code] : Object.values(all);
  for (const flow of chosen) {
    if (isJsonRecord(flow) && isJsonRecord(flow["scopes"])) {
      for (const scope of Object.keys(flow["scopes"])) scopes.add(scope);
    }
  }
  if (!isJsonRecord(code)) return { scopes: [...scopes] };
  const url = (key: string): string | undefined => {
    const found = code[key];
    return typeof found === "string" && found !== "" ? found : undefined;
  };
  const authorizationUrl = url("authorizationUrl");
  const tokenUrl = url("tokenUrl");
  const refreshUrl = url("refreshUrl");
  return {
    ...(authorizationUrl === undefined ? {} : { authorizationUrl }),
    ...(tokenUrl === undefined ? {} : { tokenUrl }),
    ...(refreshUrl === undefined ? {} : { refreshUrl }),
    scopes: [...scopes],
  };
}
