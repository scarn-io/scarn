import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { CoreError } from "@scarn/core/lib/errors";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import {
  isServingManagedConnection,
  type ServingManagedConnectionEntity,
} from "../domain/managed-connection-entity";
import { type ManagedConnectionReasonCode } from "../contracts/managed-connection-terms";
import {
  createManagedConnectionEvent,
  type ManagedConnectionEventType,
  type ManagedRefreshFailureCode,
} from "../domain/managed-connection-event";
import {
  ManagedConnectionNotReadyError,
  managedConnectionVersionConflict,
} from "./managed-connection-access";
import type { ManagedConnectionEventRepo } from "./managed-connection-event-repo";
import type { ManagedConnectionRepo } from "./managed-connection-repo";

type RequireReconnectDeps = {
  managedConnectionRepo: ManagedConnectionRepo;
  managedConnectionEventRepo: ManagedConnectionEventRepo;
};

/**
 * Inside the caller's transaction: moves the locked connection to
 * `reconnect_required`, records `events` plus a `reconnect_required` event
 * (by `actorUserId` when a user's action caused it), and returns the error
 * the caller throws after commit.
 */
export const requireReconnect = async (
  connection: ServingManagedConnectionEntity,
  reasonCode: ManagedConnectionReasonCode,
  events: readonly {
    type: ManagedConnectionEventType;
    reasonCode?: ManagedRefreshFailureCode;
  }[],
  now: Date,
  deps: RequireReconnectDeps,
  tx: DbExecutor,
  actorUserId: UuidV7 | null = null,
): Promise<{ kind: "failed"; error: CoreError }> => {
  const next = connection.requireReconnect(reasonCode, now);
  if (
    !(await deps.managedConnectionRepo.saveIfVersion(
      next,
      connection.version,
      tx,
    ))
  ) {
    throw managedConnectionVersionConflict();
  }
  for (const event of [
    ...events,
    { type: "reconnect_required" as const, reasonCode },
  ]) {
    await deps.managedConnectionEventRepo.append(
      createManagedConnectionEvent({
        projectId: connection.projectId,
        connectionId: connection.id,
        actorUserId,
        type: event.type,
        reasonCode: event.reasonCode,
        generation: next.generation,
        createdAt: now,
      }),
      tx,
    );
  }
  return {
    kind: "failed",
    error: new ManagedConnectionNotReadyError(next.state, reasonCode),
  };
};

/**
 * Internal: an HTTP connection's API refused `rejected` even after the one
 * forced refresh (or it couldn't be refreshed). Moves the connection to
 * `reconnect_required` with `token_rejected`, but only while it still serves
 * the grant and generation the token came from; otherwise someone already
 * reconnected or disconnected and nothing is written.
 */
export const rejectManagedAccessToken = async (
  input: {
    projectId: UuidV7;
    connectionId: UuidV7;
    rejected: { generation: number; grantId: UuidV7 };
  },
  deps: RequireReconnectDeps & { timeProvider: TimeProvider },
): Promise<void> => {
  await getDb().transaction(async (tx) => {
    const connection = await deps.managedConnectionRepo.loadForUpdate(
      input.projectId,
      input.connectionId,
      tx,
    );
    if (
      !connection ||
      !isServingManagedConnection(connection) ||
      connection.generation !== input.rejected.generation ||
      connection.servingGrantId !== input.rejected.grantId
    ) {
      return;
    }
    await requireReconnect(
      connection,
      "token_rejected",
      [],
      deps.timeProvider.now(),
      deps,
      tx,
    );
  });
};
