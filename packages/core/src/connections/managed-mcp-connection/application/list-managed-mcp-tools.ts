import { isServingManagedConnection } from "../domain/managed-connection-entity";
import {
  isHttpConnectionServer,
  isOAuthHttpConnectionServer,
  mcpConnectionServerOf,
} from "../domain/managed-connection-server";
import { servedHttpServerOf } from "./catalog-http-server";
import {
  acquireManagedAccessToken,
  forceRefreshManagedAccessToken,
  managedConnectionNotReady,
  type AcquireManagedAccessTokenDeps,
  type AcquireManagedAccessTokenInput,
} from "./acquire-managed-access-token";
import type { ManagedConnectionEntity } from "../domain/managed-connection-entity";
import {
  managedConnectionNotFound,
  managedConnectionProviderUnavailable,
} from "./managed-connection-access";
import {
  managedKeyCredentialOf,
  managedKeyHeaders,
} from "./managed-key-headers";
import type { ManagedKeySecrets } from "./managed-key-secrets";
import {
  httpConnectionNeedsKey,
  type ManagedHttpMcpAdapter,
} from "./managed-http-mcp-adapter";
import { bearerAuthHeaders } from "./managed-mcp-passthrough";
import type {
  ManagedMcpTool,
  ManagedMcpToolLister,
} from "./managed-mcp-tool-lister";

export type ListManagedMcpToolsDeps = AcquireManagedAccessTokenDeps & {
  managedMcpToolLister: ManagedMcpToolLister;
  managedHttpMcpAdapter: Pick<ManagedHttpMcpAdapter, "listTools">;
  managedKeySecrets: ManagedKeySecrets;
};

/**
 * A key connection's listing: one attempt with its filled headers (there is
 * nothing to refresh, so a rejection is `MANAGED_CONNECTION_PROVIDER_UNAVAILABLE`).
 */
const listKeyConnectionTools = async (
  connection: ManagedConnectionEntity,
  deps: ListManagedMcpToolsDeps,
): Promise<ManagedMcpTool[]> => {
  const credential = managedKeyCredentialOf(connection);
  if (credential === null) {
    throw new Error("expected a key connection");
  }
  if (!isServingManagedConnection(connection)) {
    throw managedConnectionNotReady(
      connection.state,
      "reasonCode" in connection ? connection.reasonCode : null,
    );
  }
  const { server } = connection;
  if (isHttpConnectionServer(server)) {
    return deps.managedHttpMcpAdapter.listTools(
      servedHttpServerOf(connection.preset, server),
    );
  }
  const listed = await deps.managedMcpToolLister.listTools({
    server,
    authHeaders: await managedKeyHeaders(credential, deps.managedKeySecrets),
  });
  if (listed.status === "listed") {
    return listed.tools;
  }
  throw managedConnectionProviderUnavailable();
};

/**
 * Internal: the tools the connection's MCP server offers, listed at the
 * connection's own resource (a grant for another resource is refused) with its
 * current access token (refreshed first if it is about to expire). If the
 * server rejects the token, it is force-refreshed once and the listing
 * retried once; `tools/list` is read-only, so the retry is safe. Any other
 * listing failure, or a second rejection, is
 * `MANAGED_CONNECTION_PROVIDER_UNAVAILABLE`. Token errors propagate as
 * {@link acquireManagedAccessToken} throws them. A key connection lists
 * once with its method's headers, filled from its secrets on the server.
 * An HTTP connection (ADR 0040), key or OAuth, lists from its stored
 * operations, with no network call.
 * Does no authorization.
 */
export const listManagedMcpTools = async (
  input: AcquireManagedAccessTokenInput,
  deps: ListManagedMcpToolsDeps,
): Promise<ManagedMcpTool[]> => {
  const connection = await deps.managedConnectionRepo.findById(
    input.projectId,
    input.connectionId,
  );
  if (!connection) {
    throw managedConnectionNotFound(input.connectionId);
  }
  if (connection.isKeyConnection) {
    return await listKeyConnectionTools(connection, deps);
  }
  if (isHttpConnectionServer(connection.server)) {
    if (!isOAuthHttpConnectionServer(connection.server)) {
      throw httpConnectionNeedsKey();
    }
    if (!isServingManagedConnection(connection)) {
      throw managedConnectionNotReady(
        connection.state,
        "reasonCode" in connection ? connection.reasonCode : null,
      );
    }
    return deps.managedHttpMcpAdapter.listTools(
      servedHttpServerOf(connection.preset, connection.server),
    );
  }
  const token = await acquireManagedAccessToken(input, deps);
  const first = await deps.managedMcpToolLister.listTools({
    server: mcpConnectionServerOf(token.server),
    authHeaders: bearerAuthHeaders(token.accessToken),
  });
  if (first.status === "listed") {
    return first.tools;
  }
  if (first.failure !== "unauthorized") {
    throw managedConnectionProviderUnavailable();
  }

  const refreshed = await forceRefreshManagedAccessToken(
    { ...input, rejectedAccessToken: token.accessToken },
    deps,
  );
  const retry = await deps.managedMcpToolLister.listTools({
    server: mcpConnectionServerOf(refreshed.server),
    authHeaders: bearerAuthHeaders(refreshed.accessToken),
  });
  if (retry.status === "listed") {
    return retry.tools;
  }
  throw managedConnectionProviderUnavailable();
};
