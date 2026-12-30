import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { InvariantViolationError } from "@scarn/core/lib/errors";
import type { TaskRunEntity } from "@scarn/core/tasks/task-run/domain/task-run-entity";
import type { ManagedConnectionEntity } from "../domain/managed-connection-entity";
import type { ManagedSealAuthorityCheck } from "../domain/managed-seal-authority";
import type { ManagedConnectionRepo } from "./managed-connection-repo";
import type { ManagedLaunchRepo } from "./managed-launch-repo";
import type { ManagedOAuthGrantRepo } from "./managed-oauth-grant-repo";

export type ReadManagedAuthorityChecksDeps = {
  managedLaunchRepo: Pick<ManagedLaunchRepo, "listOpenForRun">;
  managedConnectionRepo: Pick<ManagedConnectionRepo, "loadManyForShare">;
  managedOAuthGrantRepo: Pick<ManagedOAuthGrantRepo, "findManyByIds">;
};

/**
 * Reads what the authority fence checks for `run`: takes each distinct
 * pinned connection `FOR SHARE`, in ID order, and reads the serving grant of
 * every launch the connection still authorizes (a key connection has none).
 * An App-served launch pins no connection: it is checked with none. A run
 * with no open launch connection costs one query.
 */
export const readManagedAuthorityChecks = async (
  run: Pick<TaskRunEntity, "id" | "projectId">,
  deps: ReadManagedAuthorityChecksDeps,
  tx: DbExecutor,
): Promise<ManagedSealAuthorityCheck[]> => {
  const launches = await deps.managedLaunchRepo.listOpenForRun(run.id, tx);
  if (launches.length === 0) {
    return [];
  }
  const connectionIds = [
    ...new Set(launches.flatMap(({ connectionId }) => connectionId ?? [])),
  ].sort();
  const connections = new Map<string, ManagedConnectionEntity>(
    connectionIds.length === 0
      ? []
      : (
          await deps.managedConnectionRepo.loadManyForShare(
            run.projectId,
            connectionIds,
            tx,
          )
        ).map((connection) => [connection.id, connection]),
  );
  const authorized = launches.map((launch) => {
    const connection =
      launch.connectionId === null
        ? null
        : (connections.get(launch.connectionId) ?? null);
    return {
      launch,
      connection,
      serving: connection !== null && launch.isAuthorizedBy(connection),
    };
  });
  const grants = await deps.managedOAuthGrantRepo.findManyByIds(
    run.projectId,
    authorized.flatMap(({ serving, launch }) =>
      serving && launch.connectionId !== null && launch.grantId !== null
        ? [{ connectionId: launch.connectionId, grantId: launch.grantId }]
        : [],
    ),
    tx,
  );
  const grantKey = (connectionId: string, grantId: string) =>
    `${connectionId}:${grantId}`;
  const grantsByKey = new Map(
    grants.map((grant) => [grantKey(grant.connectionId, grant.id), grant]),
  );
  return authorized.map(({ launch, connection, serving }) => {
    if (connection === null || !serving || launch.grantId === null) {
      return { launch, connection, servingGrant: null };
    }
    const servingGrant = grantsByKey.get(
      grantKey(connection.id, launch.grantId),
    );
    if (!servingGrant) {
      throw new InvariantViolationError(
        `Managed connection ${connection.id} serves grant ${launch.grantId}, which is missing`,
      );
    }
    return { launch, connection, servingGrant };
  });
};
