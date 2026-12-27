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
};
