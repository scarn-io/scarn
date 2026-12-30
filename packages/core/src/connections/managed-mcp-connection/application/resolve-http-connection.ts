import {
  httpOperationsProblems,
  httpOperationsWarnings,
  normalizeHttpBaseUrl,
} from "@scarn/sdk/connectors";
import { normalizeMcpResourceUrl } from "@scarn/shared-core/connections";
import { CoreValidationError } from "@scarn/core/lib/errors";
import type { SaveHttpConnectionBody } from "../contracts/http-connection-contracts";
import type { HttpConnectionOAuth } from "../contracts/http-connection-definition";
import type {
  ManagedConnectionKeyFields,
  ManagedConnectionKeyHeaders,
} from "../contracts/managed-connection-key-fields";
import type { ManagedHttpConnectionServer } from "../domain/managed-connection-server";
import { isReservedAuthorizationParam } from "../domain/managed-oauth-authorization-params";
import {
  customKeyTemplateProblems,
  invalid,
  type ManagedConnectionReach,
} from "./save-custom-key-connection";

/**
 * A saved HTTP connection's body checked and resolved (ADR 0040): its server
 * (base URL, operations, OAuth settings) and, for a key connection, its key.
 */

export type ResolvedHttpConnection = {
  label: string | undefined;
  server: ManagedHttpConnectionServer;
  /** Null for a connection that signs in with OAuth. */
  key: {
    keyHeaders: ManagedConnectionKeyHeaders;
    keyFields: ManagedConnectionKeyFields;
  } | null;
  warnings: string[];
};

/** The header an OAuth connection's access token is sent in; operations can't declare it. */
const OAUTH_TOKEN_HEADER = "Authorization";

export const httpConnectionBaseUrlInvalid = (detail: string) =>
  new CoreValidationError(
    `The base URL can't be used: ${detail}`,
    "MANAGED_CONNECTION_RESOURCE_INVALID",
  );

/**
 * `url` normalized: a public https URL, or (in tests only) an http URL on
 * one of the guards' loopback origins, as custom key connections allow.
 */
const resolveBaseUrl = (url: string, reach: ManagedConnectionReach): string => {
  const normalized = normalizeHttpBaseUrl(url);
  if (normalized !== null) {
    return normalized;
  }
  const loopback = URL.parse(url)?.protocol === "http:" && reach.reaches(url);
  const resource = loopback ? normalizeMcpResourceUrl(url) : null;
  if (resource === null) {
    throw httpConnectionBaseUrlInvalid(
      "it must be a public https URL without a query, fragment or credentials",
    );
  }
  return resource;
};

const httpConnectionOAuthInvalid = (detail: string) =>
  invalid(
    `The OAuth settings can't be used: ${detail}`,
    "MANAGED_CONNECTION_OAUTH_INVALID",
  );

/**
 * One of the OAuth settings' URLs, checked: public https without a query,
 * fragment or credentials, or (in tests only) an http URL on one of the
 * guards' loopback origins. Kept as given.
 */
const checkOAuthUrl = (
  name: string,
  url: string,
  reach: ManagedConnectionReach,
): string => {
  const loopback =
    URL.parse(url)?.protocol === "http:" &&
    reach.reaches(url) &&
    normalizeMcpResourceUrl(url) !== null;
  if (normalizeHttpBaseUrl(url) === null && !loopback) {
    throw httpConnectionOAuthInvalid(
      `${name} must be a public https URL without a query, fragment or credentials`,
    );
  }
  return url;
};

const resolveOAuth = (
  oauth: NonNullable<SaveHttpConnectionBody["oauth"]>,
  reach: ManagedConnectionReach,
): HttpConnectionOAuth => {
  const reserved = Object.keys(oauth.authorizeParams ?? {}).filter((name) =>
    isReservedAuthorizationParam(name.toLowerCase()),
  );
  if (reserved.length > 0) {
    throw httpConnectionOAuthInvalid(
      `authorizeParams can't set ${reserved.join(", ")}; the sign-in sets them itself`,
    );
  }
  return {
    authorizationUrl: checkOAuthUrl(
      "authorizationUrl",
      oauth.authorizationUrl,
      reach,
    ),
    tokenUrl: checkOAuthUrl("tokenUrl", oauth.tokenUrl, reach),
    ...(oauth.revocationUrl === undefined
      ? {}
      : {
          revocationUrl: checkOAuthUrl(
            "revocationUrl",
            oauth.revocationUrl,
            reach,
          ),
        }),
    scopes: [...oauth.scopes],
    ...(oauth.authorizeParams === undefined ||
    Object.keys(oauth.authorizeParams).length === 0
      ? {}
      : { authorizeParams: { ...oauth.authorizeParams } }),
    client: {
      clientId: oauth.client.clientId,
      clientSecret: { project: oauth.client.clientSecret.project },
    },
  };
};

const resolveOAuthHttpConnection = (
  body: SaveHttpConnectionBody,
  oauthBody: NonNullable<SaveHttpConnectionBody["oauth"]>,
  reach: ManagedConnectionReach,
): ResolvedHttpConnection => {
  if (
    Object.keys(body.headers).length > 0 ||
    Object.keys(body.query).length > 0 ||
    Object.keys(body.fields).length > 0
  ) {
    throw invalid(
      "A connection signs in with OAuth or a key, not both: send oauth without headers, query or fields",
      "MANAGED_CONNECTION_AUTH_CONFLICT",
    );
  }
  const baseUrl = resolveBaseUrl(body.baseUrl, reach);
  const oauth = resolveOAuth(oauthBody, reach);
  const problems = httpOperationsProblems(body.operations, {
    reservedHeaders: [OAUTH_TOKEN_HEADER],
  });
  if (problems.length > 0) {
    throw invalid(
      `The operations can't be saved: ${problems.slice(0, 5).join("; ")}`,
      "MANAGED_CONNECTION_OPERATIONS_INVALID",
      { problems },
    );
  }
  return {
    label: body.label,
    server: {
      kind: "http",
      resource: baseUrl,
      definition: {
        baseUrl,
        operations: structuredClone(body.operations),
        requestTool: body.requestTool,
        readOnly: body.readOnly,
        oauth,
      },
    },
    key: null,
    warnings: httpOperationsWarnings(body.operations),
  };
};

export const resolveHttpConnection = (
  body: SaveHttpConnectionBody,
  reach: ManagedConnectionReach,
): ResolvedHttpConnection => {
  if (body.oauth !== undefined) {
    return resolveOAuthHttpConnection(body, body.oauth, reach);
  }
  const baseUrl = resolveBaseUrl(body.baseUrl, reach);
  const keyProblems = customKeyTemplateProblems(
    body.headers,
    Object.keys(body.fields),
    body.query,
  );
  if (
    keyProblems.unknown.length > 0 ||
    keyProblems.unused.length > 0 ||
    keyProblems.repeatedHeaders.length > 0
  ) {
    throw invalid(
      "Every {placeholder} in a header or query key must name a field, every field must be used, and each header given once",
      "MANAGED_CONNECTION_KEY_HEADERS_INVALID",
      keyProblems,
    );
  }
  const problems = httpOperationsProblems(body.operations, {
    reservedHeaders: Object.keys(body.headers),
    reservedQuery: Object.keys(body.query),
  });
  if (problems.length > 0) {
    throw invalid(
      `The operations can't be saved: ${problems.slice(0, 5).join("; ")}`,
      "MANAGED_CONNECTION_OPERATIONS_INVALID",
      { problems },
    );
  }
  const authQuery =
    Object.keys(body.query).length > 0 ? { ...body.query } : undefined;
  return {
    label: body.label,
    server: {
      kind: "http",
      resource: baseUrl,
      definition: {
        baseUrl,
        operations: structuredClone(body.operations),
        requestTool: body.requestTool,
        readOnly: body.readOnly,
        ...(authQuery === undefined ? {} : { authQuery }),
      },
    },
    key: {
      keyHeaders: { ...body.headers },
      keyFields: Object.fromEntries(
        Object.entries(body.fields).map(([field, reference]) => [
          field,
          { project: reference.project },
        ]),
      ),
    },
    warnings: httpOperationsWarnings(body.operations),
  };
};
