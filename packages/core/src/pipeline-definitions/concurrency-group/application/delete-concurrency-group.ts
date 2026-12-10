import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { ResourceNotFoundError } from "@scarn/core/lib/errors";
import { Result } from "@scarn/core/lib/result";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import {
  deleteConcurrencyGroupInputSchema,
  type DeleteConcurrencyGroupInput,
  type DeleteConcurrencyGroupResult,
} from "../contracts/concurrency-group-contracts";
import { ConcurrencyGroupInUseError } from "../domain/concurrency-group-in-use-error";
import {
  hasConcurrencyGroupReferences,
  type ConcurrencyGroupRepo,
} from "./concurrency-group-repo";

type DeleteConcurrencyGroupError =
  ResourceNotFoundError | ConcurrencyGroupInUseError;

/**
 * `DELETE /projects/:projectId/concurrency-groups/:key`: soft-deletes the
 * named group `key`, keeping its last limit, so its live Tasks finish and
 * its waiting ones are still promoted. Refused with
 * `ConcurrencyGroupInUseError` (409) while an active step version, live
 * schedule rule or chat config refers to it. Requires `executions:write`.
 */
export const deleteConcurrencyGroup = async (
  input: DeleteConcurrencyGroupInput,
  {
    userAuthz,
    concurrencyGroupRepo,
    timeProvider,
    dbExecutor,
  }: {
    userAuthz: UserAuthorizationService;
    concurrencyGroupRepo: ConcurrencyGroupRepo;
    timeProvider: TimeProvider;
    dbExecutor?: DbExecutor | undefined;
  },
): Promise<
  Result<DeleteConcurrencyGroupResult, DeleteConcurrencyGroupError>
> => {
  const { projectId, key } = deleteConcurrencyGroupInputSchema.parse(input);
  await userAuthz.requireProjectPermission({
    projectId,
    permission: "executions:write",
  });

  const run = async (
    tx: DbExecutor,
  ): Promise<
    Result<DeleteConcurrencyGroupResult, DeleteConcurrencyGroupError>
  > => {
    const group = await concurrencyGroupRepo.findByName(
      { projectId, kind: "named", name: key },
      tx,
    );
    if (!group || group.isDeleted) {
      return Result.err(new ResourceNotFoundError("Concurrency group", key));
    }
    await concurrencyGroupRepo.lockOrCreate(group, tx);
    const references = await concurrencyGroupRepo.listReferences(
      { projectId, name: key },
      tx,
    );
    if (hasConcurrencyGroupReferences(references)) {
      return Result.err(new ConcurrencyGroupInUseError(key, references));
    }
    await concurrencyGroupRepo.softDelete(
      { projectId, kind: "named", name: key },
      timeProvider.now(),
      tx,
    );
    return Result.ok({ deleted: true });
  };

  return dbExecutor
    ? await dbExecutor.transaction(run)
    : await getDb().transaction(run);
};
