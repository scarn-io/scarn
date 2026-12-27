import { servedHttpServerOf } from "./catalog-http-server";
import type { ManagedConnectionEntity } from "../domain/managed-connection-entity";
import { createManagedConnectionEvent } from "../domain/managed-connection-event";
import {
  isOAuthHttpConnectionServer,
  type ManagedHttpConnectionServer,
} from "../domain/managed-connection-server";
import type { ManagedAccessToken } from "./acquire-managed-access-token";
import { rejectManagedAccessToken } from "./require-managed-reconnect";
import {
  httpConnectionNeedsKey,
  type ManagedHttpMcpAdapter,
  type ManagedHttpMcpRequest,
  type ManagedHttpMcpResult,
} from "./managed-http-mcp-adapter";
import { managedKeyAuth, managedKeyCredentialOf } from "./managed-key-headers";
import type { ManagedKeySecrets } from "./managed-key-secrets";
import { bearerAuthHeaders } from "./managed-mcp-passthrough";
import type { ManagedMcpPassthroughResult } from "./managed-mcp-passthrough";
import {
  admittedAccessToken,
  refreshedAccessToken,
  type RelayAccessTokenDeps,
} from "./relay-access-token";

export type ServeManagedHttpCallDeps = RelayAccessTokenDeps & {
  managedHttpMcpAdapter: ManagedHttpMcpAdapter;
  managedKeySecrets: ManagedKeySecrets;
};

type HttpCallRequest = Pick<
  ManagedHttpMcpRequest,
  "method" | "headers" | "body" | "signal"
>;

/** A key connection's call: its filled headers and query keys, and `key_rejected` on a 401. */
const serveWithKey = async (
  request: HttpCallRequest,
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

/**
 * An OAuth connection's call: `Authorization: Bearer` with the grant's
 * access token (cached as the MCP relay's is). A 401 gets one forced
 * refresh and one resend of the buffered body; a second 401, or a 401 to a
 * token that can't be refreshed, moves the connection to
 * `reconnect_required` (`token_rejected`) and the answer carries the fixed
 * reconnect message.
 */
const serveWithAccessToken = async (
  request: HttpCallRequest,
  connection: ManagedConnectionEntity,
  server: ManagedHttpConnectionServer,
  deps: ServeManagedHttpCallDeps,
): Promise<Extract<ManagedMcpPassthroughResult, { kind: "forwarded" }>> => {
  const send = (token: ManagedAccessToken): Promise<ManagedHttpMcpResult> =>
    deps.managedHttpMcpAdapter.serve({
      label: connection.label,
      server: servedHttpServerOf(connection.preset, server),
      method: request.method,
      headers: request.headers,
      body: request.body,
      authHeaders: bearerAuthHeaders(token.accessToken),
      authQuery: {},
      secretValues: [token.accessToken],
      signIn: "oauth",
      signal: request.signal,
    });
  let token = await admittedAccessToken(connection, deps);
  let served = await send(token);
  if (served.keyRejected && token.refreshable) {
    await served.forwarded.body?.cancel().catch(() => undefined);
    token = await refreshedAccessToken(connection, token, deps);
    served = await send(token);
  }
  if (served.keyRejected) {
    deps.managedAccessTokenCache.evictRejected(
      { projectId: connection.projectId, connectionId: connection.id },
      token.accessToken,
    );
    await rejectManagedAccessToken(
      {
        projectId: connection.projectId,
        connectionId: connection.id,
        rejected: token,
      },
      deps,
    );
  }
  return served.forwarded;
};

/**
 * The relay's steps 3 and 4 for an HTTP connection (ADR 0040): the adapter
 * answers the MCP request itself and sends plain HTTP to the API, only ever
 * to the base URL's origin, redacting every key value or access token from
 * what it returns. A key connection sends its key's headers and query keys;
 * a 401 records `key_rejected` and isn't retried. An OAuth connection sends
 * its access token (see {@link serveWithAccessToken}). An HTTP connection
 * with neither is refused.
 */
export const serveManagedHttpCall = (
  request: HttpCallRequest,
  connection: ManagedConnectionEntity,
  server: ManagedHttpConnectionServer,
  deps: ServeManagedHttpCallDeps,
): Promise<Extract<ManagedMcpPassthroughResult, { kind: "forwarded" }>> =>
  connection.isKeyConnection || !isOAuthHttpConnectionServer(server)
    ? serveWithKey(request, connection, server, deps)
    : serveWithAccessToken(request, connection, server, deps);
