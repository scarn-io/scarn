import { connectorForApiHost } from "@scarn/sdk/connectors";
import { managedConnectionNameSchema } from "@scarn/shared-core/connections";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { CoreError } from "@scarn/core/lib/errors";
import {
  saveHttpConnectionSchema,
  type HttpConnectionContract,
  type SaveHttpConnectionInput,
} from "../contracts/http-connection-contracts";
import {
  ManagedConnectionEntity,
  redefineManagedConnection,
} from "../domain/managed-connection-entity";
import { createManagedConnectionEvent } from "../domain/managed-connection-event";
import { MANAGED_CONNECTION_CUSTOM_KEY_METHOD } from "../contracts/managed-connection-key-fields";
import {
  isHttpConnectionServer,
  isOAuthHttpConnectionServer,
  type ManagedHttpConnectionServer,
} from "../domain/managed-connection-server";
import {
  managedConnectionNameTaken,
  managedConnectionVersionConflict,
} from "./managed-connection-access";
import { managedConnectionToContract } from "./managed-connection-contract-mapper";
import { httpOAuthSettingsKey } from "./managed-oauth-providers";
import { cancelOpenManagedOAuthAttempts } from "./open-managed-oauth-attempt";
import {
  resolveHttpConnection,
  type ResolvedHttpConnection,
} from "./resolve-http-connection";
import type { ManagedOAuthAttemptRepo } from "./managed-oauth-attempt-repo";
import {
  requireCustomKeyWriter,
  requireSecretsExist,
  type SaveCustomKeyConnectionDeps,
} from "./save-custom-key-connection";

export type SaveHttpConnectionDeps = SaveCustomKeyConnectionDeps & {
  managedOAuthAttemptRepo: ManagedOAuthAttemptRepo;
};

/** Whether `a` and `b` sign in the same way: the same base URL and OAuth settings. */
const sameSignIn = (
  a: ManagedConnectionEntity["server"],
  b: ManagedHttpConnectionServer,
): boolean =>
  isOAuthHttpConnectionServer(a) &&
  isOAuthHttpConnectionServer(b) &&
  a.resource === b.resource &&
  httpOAuthSettingsKey(a.definition.oauth) ===
    httpOAuthSettingsKey(b.definition.oauth);

const managedConnectionSignInChanged = (state: string) =>
  new CoreError({
    code: "MANAGED_CONNECTION_STATE_CONFLICT",
    message:
      "Disconnect this connection before changing its base URL or OAuth settings",
    status: 409,
    meta: { transition: "redefine", state },
  });

const suggestedConnectorFor = (
  baseUrl: string,
): HttpConnectionContract["suggestedConnector"] => {
  const connector = connectorForApiHost(new URL(baseUrl).hostname);
  return connector === undefined
    ? null
    : { id: connector.id, label: connector.label };
};

/**
 * Creates or replaces the project's custom HTTP connection `name` (ADR
 * 0040): a plain HTTP API the relay serves as MCP, signed in to with a key
 * whose header and query-string templates are filled from fields that point
 * at project secrets. `baseUrl` must be public https without a query,
 * fragment or credentials (422 `MANAGED_CONNECTION_RESOURCE_INVALID`); every
 * `{placeholder}` must name a field, every field be used and each header
 * given once (422 `MANAGED_CONNECTION_KEY_HEADERS_INVALID`); the operations
 * must pass `httpOperationsProblems`, with the key's headers and query keys
 * reserved (422 `MANAGED_CONNECTION_OPERATIONS_INVALID`, the list in
 * `problems`); every referenced secret must exist (422
 * `MANAGED_CONNECTION_SECRET_MISSING`).
 *
 * Or, instead of a key, `oauth` settings (422
 * `MANAGED_CONNECTION_AUTH_CONFLICT` alongside headers, query or fields):
 * every URL public https (422 `MANAGED_CONNECTION_OAUTH_INVALID`), no
 * `authorizeParams` the sign-in sets itself (same code), and the client
 * secret's project secret must exist (422
 * `MANAGED_CONNECTION_SECRET_MISSING`). Operations can't declare the
 * `Authorization` header the token is sent in.
 *
 * New connections are read-only unless `readOnly: false` is sent. A key
 * connection is `ready` once saved; an OAuth one is `disconnected` until a
 * connect (`POST .../http-connections/:name/connect`) completes. Saving
 * again replaces the definition (and key) and bumps `generation`, so cached
 * tool listings are dropped; see `saveOAuthConnection` for what saving an
 * OAuth connection again may change. A
 * same-named MCP connection is 409 `MANAGED_CONNECTION_EXISTS`. Several
 * HTTP connections may share a base URL. Requires `secrets:write` and
 * `settings:write`. Nothing returned holds a secret value.
 */
export const saveHttpConnection = async (
  input: {
    projectId: UuidV7;
    name: string;
    body: SaveHttpConnectionInput;
  },
  deps: SaveHttpConnectionDeps,
): Promise<HttpConnectionContract> => {
  await requireCustomKeyWriter(deps.userAuthz, input.projectId);
  const name = managedConnectionNameSchema.parse(input.name);
  const resolved = resolveHttpConnection(
    saveHttpConnectionSchema.parse(input.body),
    deps.managedConnectionReach,
  );

  const saveIfVersion = async (
    connection: ManagedConnectionEntity,
    version: number,
    tx: DbExecutor,
  ) => {
    if (
      !(await deps.managedConnectionRepo.saveIfVersion(connection, version, tx))
    ) {
      throw managedConnectionVersionConflict();
    }
  };

  const saveKeyConnection = async (
    existing: ManagedConnectionEntity | null,
    current: ResolvedHttpConnection,
    key: NonNullable<ResolvedHttpConnection["key"]>,
    now: Date,
    tx: DbExecutor,
  ): Promise<ManagedConnectionEntity> => {
    const useKey = {
      method: MANAGED_CONNECTION_CUSTOM_KEY_METHOD,
      optionChoices: {},
      keyFields: key.keyFields,
      keyHeaders: key.keyHeaders,
      server: current.server,
      savedByUserId: deps.userAuthz.actorId,
      now,
    };
    if (existing) {
      const connection = existing.useKey(useKey);
      await saveIfVersion(connection, existing.version, tx);
      return connection;
    }
    const connection = ManagedConnectionEntity.create({
      projectId: input.projectId,
      name,
      label: current.label ?? name,
      preset: null,
      server: current.server,
      now,
    }).useKey(useKey);
    await deps.managedConnectionRepo.insert(connection, tx);
    return connection;
  };

  /**
   * A new OAuth connection starts disconnected; it serves nothing until a
   * connect completes. A key connection switching to OAuth, or a connect in
   * flight, is disconnected first (the key is dropped, the attempt
   * cancelled). Changing the base URL or sign-in settings of a connection
   * that has, or is getting, a grant is a 409: disconnect it first, so the
   * grant is revoked with the client it was issued to.
   */
  const saveOAuthConnection = async (
    existing: ManagedConnectionEntity | null,
    current: ResolvedHttpConnection,
    now: Date,
    tx: DbExecutor,
  ): Promise<ManagedConnectionEntity> => {
    if (!existing) {
      const connection = ManagedConnectionEntity.create({
        projectId: input.projectId,
        name,
        label: current.label ?? name,
        preset: null,
        server: current.server,
        now,
      });
      await deps.managedConnectionRepo.insert(connection, tx);
      return connection;
    }
    let from = existing;
    if (existing.isKeyConnection || existing.state === "connecting") {
      from = existing.disconnect(now);
      await cancelOpenManagedOAuthAttempts(
        existing,
        deps.managedOAuthAttemptRepo,
        now,
        tx,
      );
      await deps.managedConnectionEventRepo.append(
        createManagedConnectionEvent({
          projectId: input.projectId,
          connectionId: existing.id,
          actorUserId: deps.userAuthz.actorId,
          type: "disconnected",
          generation: from.generation,
          createdAt: now,
        }),
        tx,
      );
    } else if (
      existing.state !== "disconnected" &&
      !sameSignIn(existing.server, current.server)
    ) {
      throw managedConnectionSignInChanged(existing.state);
    }
    const connection = redefineManagedConnection(from, current.server, now);
    await saveIfVersion(connection, existing.version, tx);
    return connection;
  };

  const saved = await getDb().transaction(async (tx) => {
    await requireCustomKeyWriter(deps.userAuthz, input.projectId, tx);
    await requireSecretsExist(
      input.projectId,
      resolved.key?.keyFields ?? {
        clientSecret: {
          project:
            resolved.server.definition.oauth?.client.clientSecret.project ?? "",
        },
      },
      deps.managedKeySecrets,
      tx,
    );
    const now = deps.timeProvider.now();
    const existing = await deps.managedConnectionRepo.loadByNameForUpdate(
      input.projectId,
      name,
      tx,
    );
    if (existing && !isHttpConnectionServer(existing.server)) {
      throw managedConnectionNameTaken(name);
    }
    const connection =
      resolved.key === null
        ? await saveOAuthConnection(existing, resolved, now, tx)
        : await saveKeyConnection(existing, resolved, resolved.key, now, tx);
    if (resolved.key !== null) {
      await deps.managedConnectionEventRepo.append(
        createManagedConnectionEvent({
          projectId: input.projectId,
          connectionId: connection.id,
          actorUserId: deps.userAuthz.actorId,
          type: "key_saved",
          generation: connection.generation,
          createdAt: now,
        }),
        tx,
      );
    }
    return connection;
  });

  return {
    ...(await managedConnectionToContract(saved, deps)),
    method: saved.method,
    fields: { ...saved.keyFields },
    headers: { ...saved.keyHeaders },
    query: { ...resolved.server.definition.authQuery },
    warnings: resolved.warnings,
    suggestedConnector: suggestedConnectorFor(resolved.server.resource),
  };
};
