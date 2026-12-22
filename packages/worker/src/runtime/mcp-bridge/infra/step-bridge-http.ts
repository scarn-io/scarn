import type { IncomingMessage, ServerResponse } from "node:http";
import type {
  McpBridgeCallResponse,
  McpBridgeErrorResponse,
} from "@scarn/sdk/contracts/mcp-bridge";
import type { StepBridgeRelayResult } from "../application/step-bridge-relay";

/** The step bridge's JSON request and response helpers. */

const INVALID_JSON = Symbol("invalid-json");

export function parseJson(body: string): unknown {
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return INVALID_JSON;
  }
}

/**
 * Reads the body, or returns `null` once it exceeds the limit. An oversized
 * body is still drained (not stored) so the 413 reaches the client.
 */
export async function readBody(
  req: IncomingMessage,
  maxBytes: number,
): Promise<string | null> {
  const declared = Number(req.headers["content-length"] ?? 0);
  if (declared > maxBytes) {
    req.resume();
    return null;
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = chunk as Buffer;
    size += buffer.length;
    if (size <= maxBytes) {
      chunks.push(buffer);
    }
  }
  if (size > maxBytes) {
    return null;
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function respondError(
  res: ServerResponse,
  status: number,
  error: string,
) {
  const body: McpBridgeErrorResponse = { error };
  respondJson(res, status, body);
}

export function respondJson(
  res: ServerResponse,
  status: number,
  body:
    | McpBridgeCallResponse
    | McpBridgeErrorResponse
    | StepBridgeRelayResult["body"],
): void {
  if (res.headersSent || res.destroyed) {
    return;
  }
  const json = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(json),
  });
  res.end(json);
}
