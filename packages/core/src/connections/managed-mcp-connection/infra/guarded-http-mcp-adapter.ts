import type { AnyJsonObject } from "@scarn/core/common/contracts/json";
import type {
  ManagedHttpMcpAdapter,
  ManagedHttpMcpRequest,
  ManagedHttpMcpResult,
} from "../application/managed-http-mcp-adapter";
import type { ManagedMcpTool } from "../application/managed-mcp-tool-lister";
import type { ManagedHttpConnectionServer } from "../domain/managed-connection-server";
import { serveHttpMcp } from "./http-mcp-adapter";
import { listHttpTools } from "./http-mcp-tools";
import type { ManagedConnectionGuards } from "./managed-connection-guards";

export type GuardedHttpMcpAdapterOptions = {
  guards: ManagedConnectionGuards;
  /** The most one API request may take; the adapter's default when absent. */
  timeoutMs?: number;
};

/**
 * {@link serveHttpMcp} on the connection's guard from
 * {@link ManagedConnectionGuards}, which reaches only the base URL's origin.
 */
export class GuardedHttpMcpAdapter implements ManagedHttpMcpAdapter {
  private readonly guards: ManagedConnectionGuards;
  private readonly timeoutMs: number | undefined;

  constructor(options: GuardedHttpMcpAdapterOptions) {
    this.guards = options.guards;
    this.timeoutMs = options.timeoutMs;
  }

  async serve(request: ManagedHttpMcpRequest): Promise<ManagedHttpMcpResult> {
    const result = await serveHttpMcp({
      label: request.label,
      definition: request.server.definition,
      auth: {
        headers: { ...request.authHeaders },
        query: { ...request.authQuery },
        ...(request.fixedHeaders === undefined
          ? {}
          : { fixedHeaders: { ...request.fixedHeaders } }),
      },
      secretValues: request.secretValues,
      ...(request.signIn === undefined ? {} : { signIn: request.signIn }),
      ...(request.permissionMissingMessage === undefined
        ? {}
        : { permissionMissingMessage: request.permissionMissingMessage }),
      guard: this.guards.for(request.server),
      ...(this.timeoutMs === undefined ? {} : { timeoutMs: this.timeoutMs }),
      signal: request.signal,
      method: request.method,
      headers: request.headers,
      body: request.body,
    });
    return {
      forwarded: {
        kind: "forwarded",
        status: result.status,
        headers: result.headers,
        body: result.body === null ? null : new Response(result.body).body,
        closed: Promise.resolve(),
      },
      keyRejected: result.keyRejected,
    };
  }

  listTools(server: ManagedHttpConnectionServer): ManagedMcpTool[] {
    return listHttpTools(server.definition).map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: JSON.parse(
        JSON.stringify(tool.inputSchema),
      ) as AnyJsonObject,
      readOnlyHint: tool.annotations.readOnlyHint,
    }));
  }
}
