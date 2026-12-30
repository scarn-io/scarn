import type { ManagedConnectionEntity } from "../domain/managed-connection-entity";
import {
  isHttpConnectionServer,
  mcpConnectionServerOf,
  type ManagedMcpConnectionServer,
} from "../domain/managed-connection-server";
import type { ManagedAccessToken } from "./acquire-managed-access-token";
import {
  managedKeyCredentialOf,
  managedKeyHeaders,
} from "./managed-key-headers";
import {
  bearerAuthHeaders,
  type ManagedMcpPassthrough,
  type ManagedMcpPassthroughRequest,
  type ManagedMcpPassthroughResult,
} from "./managed-mcp-passthrough";
import {
  admittedAccessToken,
  refreshedAccessToken,
} from "./relay-access-token";
import {
  serveManagedHttpCall,
  type ServeManagedHttpCallDeps,
} from "./serve-managed-http-call";

export type ForwardToManagedConnectionDeps = ServeManagedHttpCallDeps & {
  managedMcpPassthrough: ManagedMcpPassthrough;
};

type Forward = (
  server: ManagedMcpConnectionServer,
  authHeaders: Readonly<Record<string, string>>,
) => Promise<ManagedMcpPassthroughResult>;

/** An OAuth connection: token, forward, and one refresh and resend on 401. */
const forwardWithAccessToken = async (
  forward: Forward,
  connection: ManagedConnectionEntity,
  deps: ForwardToManagedConnectionDeps,
): Promise<ManagedMcpPassthroughResult> => {
  const send = ({ server, accessToken }: ManagedAccessToken) =>
    forward(mcpConnectionServerOf(server), bearerAuthHeaders(accessToken));
  const token = await admittedAccessToken(connection, deps);
  const result = await send(token);
  if (result.kind === "rejected" && result.status === 401) {
    return await send(await refreshedAccessToken(connection, token, deps));
  }
  return result;
};

/**
 * The relay's steps 3 and 4 for a launch that pinned a connection: an HTTP
 * connection is answered by the HTTP adapter, an OAuth MCP connection is
 * forwarded with its access token, a key MCP connection with its key's
 * headers.
 */
export const forwardToManagedConnection = async (
  request: Pick<
    ManagedMcpPassthroughRequest,
    "method" | "headers" | "body" | "signal"
  >,
  connection: ManagedConnectionEntity,
  deps: ForwardToManagedConnectionDeps,
): Promise<ManagedMcpPassthroughResult> => {
  const forward: Forward = (server, authHeaders) =>
    deps.managedMcpPassthrough.forward({
      server,
      method: request.method,
      headers: request.headers,
      body: request.body,
      authHeaders,
      signal: request.signal,
    });

  const credential = managedKeyCredentialOf(connection);
  const { server } = connection;
  if (isHttpConnectionServer(server)) {
    return await serveManagedHttpCall(request, connection, server, deps);
  }
  if (credential === null) {
    return await forwardWithAccessToken(forward, connection, deps);
  }
  return await forward(
    server,
    await managedKeyHeaders(credential, deps.managedKeySecrets),
  );
};
