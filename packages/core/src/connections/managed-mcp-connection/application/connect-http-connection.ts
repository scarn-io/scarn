import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { CoreError, ResourceNotFoundError } from "@scarn/core/lib/errors";
import {
  isHttpConnectionServer,
  isOAuthHttpConnectionServer,
} from "../domain/managed-connection-server";
import { httpConnectionNotHttp } from "./call-http-connection-tool";
import { requireConnectionWriter } from "./managed-connection-access";
import type {
  ManagedOAuthStartBinding,
  StartManagedOAuthResponse,
} from "./open-managed-oauth-attempt";
import {
  startManagedConnection,
  type StartManagedConnectionDeps,
} from "./start-managed-connection";
import { startManagedReconnect } from "./start-managed-reconnect";

export const httpConnectionNotOAuth = (name: string) =>
  new CoreError({
    code: "MANAGED_CONNECTION_NOT_OAUTH",
    message: `The HTTP connection "${name}" signs in with a key, not OAuth. Save it with OAuth settings first.`,
    status: 409,
  });

/** States in which the connection holds a grant, so signing in again is a reconnect. */
const GRANTED_STATES = new Set([
  "ready",
  "ready_with_pending_reconnect",
  "reconnect_required",
]);

/**
 * Starts signing the project's OAuth HTTP connection `name` in (ADR 0040,
 * plan decision 13): a first connect when it has no grant, else a reconnect,
 * in which the current grant keeps serving until the new one is confirmed.
 * The connection is the saved row: its OAuth settings fix the authorization
 * server and client, so nothing is discovered or registered. A connection
 * that isn't HTTP is 409 `MANAGED_CONNECTION_NOT_HTTP`; an HTTP connection
 * without OAuth settings is 409 `MANAGED_CONNECTION_NOT_OAUTH`. Requires
 * `secrets:write`.
 */
export const connectHttpConnection = async <
  B extends ManagedOAuthStartBinding,
>(
  input: { projectId: UuidV7; name: string; binding: B },
  deps: StartManagedConnectionDeps,
): Promise<StartManagedOAuthResponse<B>> => {
  await requireConnectionWriter(deps.userAuthz, input.projectId);
  const connection = await deps.managedConnectionRepo.loadByName(
    input.projectId,
    input.name,
  );
  if (!connection) {
    throw new ResourceNotFoundError("Managed connection", input.name);
  }
  const { server } = connection;
  if (!isHttpConnectionServer(server)) {
    throw httpConnectionNotHttp(input.name);
  }
  if (!isOAuthHttpConnectionServer(server) || connection.isKeyConnection) {
    throw httpConnectionNotOAuth(input.name);
  }
  if (GRANTED_STATES.has(connection.state)) {
    return await startManagedReconnect(
      {
        projectId: input.projectId,
        connectionId: connection.id,
        binding: input.binding,
      },
      deps,
    );
  }
  return await startManagedConnection(
    {
      projectId: input.projectId,
      definition: {
        name: connection.name,
        label: connection.label,
        preset: connection.preset,
        optionChoices: connection.optionChoices,
        server,
      },
      binding: input.binding,
    },
    deps,
  );
};
