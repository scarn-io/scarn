import { CoreError } from "@scarn/core/lib/errors";
import type { ManagedHttpConnectionServer } from "../domain/managed-connection-server";
import type { ManagedMcpPassthroughResult } from "./managed-mcp-passthrough";
import type { ManagedMcpTool } from "./managed-mcp-tool-lister";

/** An HTTP connection without a key: phase 1 supports only API keys (ADR 0040, decision 12). */
export const httpConnectionNeedsKey = () =>
  new CoreError({
    code: "MANAGED_HTTP_CONNECTION_KEY_REQUIRED",
    message:
      "HTTP connections sign in with an API key only. Save the connection with a key.",
    status: 409,
  });

export type ManagedHttpMcpRequest = {
  /** The connection's label, as tool results and errors name the API. */
  label: string;
  server: ManagedHttpConnectionServer;
  method: "POST" | "DELETE";
  headers: Headers;
  body: Uint8Array<ArrayBuffer> | null;
  /** The sign-in method's filled headers; they win over anything the agent passes. */
  authHeaders: Readonly<Record<string, string>>;
  /** The sign-in method's filled query keys. */
  authQuery: Readonly<Record<string, string>>;
  /** Every key value (or access token), redacted from everything handed back. */
  secretValues: readonly string[];
  /**
   * What signs the calls in: a key, an OAuth access token, or a GitHub App
   * installation token (both `Authorization: Bearer`).
   */
  signIn?: HttpSignIn;
  /** Headers the API always needs that aren't secret (not redacted); the auth headers win over them. */
  fixedHeaders?: Readonly<Record<string, string>>;
  /**
   * The tool result text when the API answers 403 because the token lacks a
   * permission (GitHub's "Resource not accessible by integration").
   */
  permissionMissingMessage?: string;
  signal: AbortSignal;
};

export type HttpSignIn = "key" | "oauth" | "githubApp";

export type ManagedHttpMcpResult = {
  /** The adapter's MCP answer; API failures arrive inside it, never as a status. */
  forwarded: Extract<ManagedMcpPassthroughResult, { kind: "forwarded" }>;
  /** The API answered 401: the connection's key or access token was refused. */
  keyRejected: boolean;
};

/**
 * Answers one relayed MCP request for an HTTP connection (ADR 0040): the
 * relay's MCP server for a plain HTTP API, sending its requests through the
 * connection's guard, allowed only the base URL's origin.
 */
export interface ManagedHttpMcpAdapter {
  serve(request: ManagedHttpMcpRequest): Promise<ManagedHttpMcpResult>;
  /** What `tools/list` returns for `server`, built from its operations with no network call. */
  listTools(server: ManagedHttpConnectionServer): ManagedMcpTool[];
}
