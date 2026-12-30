import type { HttpOperation } from "@scarn/sdk/connectors";

/**
 * What an HTTP connection serves as MCP (ADR 0040): the API's normalized
 * `baseUrl`, the operations served as tools, whether the generic
 * `http_request` tool is offered, and whether the connection is limited to
 * read-only operations. New connections start read-only.
 *
 * `authQuery` holds the key's query-string templates (query key → template
 * with `{field}` placeholders naming the connection's key fields), for APIs
 * that take a key as `?api_key=`; its header templates are the connection's
 * `keyHeaders`. Absent when the key is sent only in headers.
 */
export type HttpConnectionDefinition = {
  baseUrl: string;
  operations: readonly HttpOperation[];
  requestTool: boolean;
  readOnly: boolean;
  authQuery?: Readonly<Record<string, string>>;
  oauth?: HttpConnectionOAuth;
};

/**
 * How an HTTP connection signs in with OAuth 2 (authorization code with
 * PKCE), instead of a key. Every URL is a public https URL; they may sit on
 * different origins from each other and from the base URL. The client
 * secret points at a project secret by name and is never stored here.
 */
export type HttpConnectionOAuth = {
  authorizationUrl: string;
  tokenUrl: string;
  revocationUrl?: string;
  scopes: readonly string[];
  authorizeParams?: Readonly<Record<string, string>>;
  client: {
    clientId: string;
    clientSecret: { project: string };
  };
};
