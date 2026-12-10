import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { PersistenceError } from "@scarn/core/lib/errors";
import { Result } from "@scarn/core/lib/result";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import {
  upsertConcurrencyGroupInputSchema,
  type ConcurrencyGroupContract,
  type UpsertConcurrencyGroupInput,
} from "../contracts/concurrency-group-contracts";
import { ConcurrencyGroupEntity } from "../domain/concurrency-group-entity";
import { ConcurrencyGroupScopeChangedError } from "../domain/concurrency-group-scope-changed-error";
import { concurrencyGroupToContract } from "./concurrency-group-contract-mapper";
import type { ConcurrencyGroupRepo } from "./concurrency-group-repo";

/**
 * `PUT /projects/:projectId/concurrency-groups/:key`: writes the named
 * group `key`, creating it or restoring a deleted one on its row. `max` and
 * `waiting` apply from the next arrival or promotion; a change of `per` is
 * refused with `ConcurrencyGroupScopeChangedError` (409) while live Tasks
 * hold the group. Requires `executions:write`.
 */
export const upsertConcurrencyGroup = async (
  input: UpsertConcurrencyGroupInput,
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
  Result<ConcurrencyGroupContract, ConcurrencyGroupScopeChangedError>
> => {
  const { projectId, key, per, max, waiting, description } =
    upsertConcurrencyGroupInputSchema.parse(input);
  await userAuthz.requireProjectPermission({
    projectId,
    permission: "executions:write",
  });
  const group = ConcurrencyGroupEntity.create({
    projectId,
    kind: "named",
    name: key,
    per,
    limit: { max, waiting },
    description: description ?? null,
    now: timeProvider.now(),
  });

  const run = async (
    tx: DbExecutor,
  ): Promise<
    Result<ConcurrencyGroupContract, ConcurrencyGroupScopeChangedError>
  > => {
    const locked = await concurrencyGroupRepo.lockOrCreate(group, tx);
    if (locked.per !== per) {
      const liveTasks = await concurrencyGroupRepo.countLiveMembers(
        locked.id,
        tx,
      );
      if (liveTasks > 0) {
        return Result.err(
          new ConcurrencyGroupScopeChangedError({
            kind: "named",
            name: key,
            from: locked.per,
            to: per,
            liveTasks,
          }),
        );
      }
    }
    await concurrencyGroupRepo.upsert(group, tx);
    const [stored] = await concurrencyGroupRepo.listLiveWithCounts(
      { projectId, kind: "named", name: key },
      tx,
    );
    if (!stored) {
      throw new PersistenceError(
        `Failed to read back concurrency group ${projectId}/named/${key}`,
        "CONCURRENCY_GROUP_UPSERT_FAILED",
      );
    }
    return Result.ok(
      concurrencyGroupToContract(
        stored,
        await concurrencyGroupRepo.listReferences({ projectId, name: key }, tx),
      ),
    );
  };

  return dbExecutor
    ? await dbExecutor.transaction(run)
    : await getDb().transaction(run);
};
