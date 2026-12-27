import type { TimeProvider } from "@scarn/core/lib/time-provider";
import { servedHttpServerOf } from "./catalog-http-server";
import type { ManagedConnectionEntity } from "../domain/managed-connection-entity";
import { createManagedConnectionEvent } from "../domain/managed-connection-event";
import type { ManagedHttpConnectionServer } from "../domain/managed-connection-server";
import type { ManagedConnectionEventRepo } from "./managed-connection-event-repo";
import {
  httpConnectionNeedsKey,
  type ManagedHttpMcpAdapter,
  type ManagedHttpMcpRequest,
} from "./managed-http-mcp-adapter";
import { managedKeyAuth, managedKeyCredentialOf } from "./managed-key-headers";
import type { ManagedKeySecrets } from "./managed-key-secrets";
import type { ManagedMcpPassthroughResult } from "./managed-mcp-passthrough";

export type ServeManagedHttpCallDeps = {
  managedHttpMcpAdapter: ManagedHttpMcpAdapter;
  managedKeySecrets: ManagedKeySecrets;
  managedConnectionEventRepo: Pick<ManagedConnectionEventRepo, "append">;
  timeProvider: TimeProvider;
};

/**
 * The relay's steps 3 and 4 for an HTTP connection (ADR 0040): the adapter
 * answers the MCP request itself and sends plain HTTP to the API with the
 * key's headers and query keys, redacting every key value from what it returns. A 401 from
 * the API records `key_rejected` and isn't retried. An HTTP connection
 * without a key is refused: phase 1 supports only API keys.
 */
export const serveManagedHttpCall = async (
  request: Pick<
    ManagedHttpMcpRequest,
    "method" | "headers" | "body" | "signal"
  >,
  connection: ManagedConnectionEntity,
  server: ManagedHttpConnectionServer,
  deps: ServeManagedHttpCallDeps,
): Promise<Extract<ManagedMcpPassthroughResult, { kind: "forwarded" }>> => {
  const credential = managedKeyCredentialOf(connection);
  if (credential === null) {
    throw httpConnectionNeedsKey();
  }
  const auth = await managedKeyAuth(credential, deps.managedKeySecrets);
  const served = await deps.managedHttpMcpAdapter.serve({
    label: connection.label,
    server: servedHttpServerOf(connection.preset, server),
    method: request.method,
    headers: request.headers,
    body: request.body,
    authHeaders: auth.headers,
    authQuery: auth.query,
    secretValues: auth.secretValues,
    signal: request.signal,
  });
  if (served.keyRejected) {
    await deps.managedConnectionEventRepo.append(
      createManagedConnectionEvent({
        projectId: connection.projectId,
        connectionId: connection.id,
        actorUserId: null,
        type: "key_rejected",
        generation: connection.generation,
        createdAt: deps.timeProvider.now(),
      }),
    );
  }
  return served.forwarded;
};
