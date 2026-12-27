import type { HttpOperation } from "@scarn/sdk/connectors";

/**
 * What an HTTP connection serves as MCP (ADR 0040): the API's normalized
 * `baseUrl`, the operations served as tools, whether the generic
 * `http_request` tool is offered, and whether the connection is limited to
 * read-only operations. New connections start read-only.
 */
export type HttpConnectionDefinition = {
  baseUrl: string;
  operations: readonly HttpOperation[];
  requestTool: boolean;
  readOnly: boolean;
};
