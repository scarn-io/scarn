import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import {
  InvariantViolationError,
  PersistenceError,
} from "@scarn/core/lib/errors";
import { workItemEntityToContract } from "./work-item-contract-mapper";
import {
  buildUpsertCandidates,
  getWorkItemSourceIdentity,
  preserveStoredParentAndLabels,
  sourceIdentityKeyOf,
} from "./upsert-work-item-candidates";
import { tellUpsertedWorkItemEvents } from "./tell-upserted-work-item-events";
import {
  applySyncedStateChangesToSummaries,
  isSourceNewer,
} from "./upsert-work-item-summaries";
import type {
  SavedWorkItemSummary,
  WorkItemSourceState,
} from "./work-item-source-state";
import {
  upsertWorkItemsInputSchema,
  type WorkItemContract,
  type UpsertWorkItemInput,
  type UpsertWorkItemsInput,
} from "../contracts/work-item-contracts";
import type { WorkItemEntity } from "../domain/work-item-entity";
import {
  setWorkItemState,
  type SetWorkItemStateDeps,
} from "./set-work-item-state";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";

export type UpsertWorkItemsDeps = SetWorkItemStateDeps & {
  userAuthz: UserAuthorizationService;
};

/**
 * The upsert never changes an existing item's state, so a close or reopen
 * reported by the source is handed to `setWorkItemState` here. New items were
 * inserted with their incoming state and need nothing more.
 *
 * Without a caller's transaction, each `setWorkItemState` call opens its own,
 * so a state change and the readiness it causes land together even though
 * the upsert's field writes before it are not part of that transaction.
 */
const applySyncedStateChanges = async (
  saved: WorkItemEntity[],
  incoming: WorkItemEntity[],
  existingBySourceIdentity: Map<string, WorkItemEntity>,
  deps: UpsertWorkItemsDeps,
): Promise<WorkItemEntity[]> => {
  const incomingStateBySourceIdentity = new Map(
    incoming.map((workItem) => [sourceIdentityKeyOf(workItem), workItem.state]),
  );
  const toClose: WorkItemEntity[] = [];
  const toReopen: WorkItemEntity[] = [];
  for (const workItem of saved) {
    const key = sourceIdentityKeyOf(workItem);
    const incomingState = incomingStateBySourceIdentity.get(key);
    if (
      !existingBySourceIdentity.has(key) ||
      incomingState === workItem.state
    ) {
      continue;
    }
    (incomingState === "closed" ? toClose : toReopen).push(workItem);
  }

  const changed = [
    ...(await setWorkItemState(
      toClose,
      {
        state: "closed",
        reason: "completed",
        resolution: null,
        closedByUserId: null,
      },
      deps,
    )),
    ...(await setWorkItemState(toReopen, { state: "open" }, deps)),
  ];
  const changedById = new Map(
    changed.map((workItem) => [workItem.id, workItem]),
  );

  return saved.map((workItem) => changedById.get(workItem.id) ?? workItem);
};

export type UpsertWorkItemsOptions = {
  /**
   * Only update an existing item when the incoming `sourceUpdatedAt` is
   * strictly newer than the stored one (see
   * `WorkItemRepo.saveManyIfSourceNewer`). Items the guard rejects are left
   * untouched and are left out of the result, so a shorter result means some
   * inputs were stale no-ops.
   */
  onlyIfSourceNewer?: boolean;
  /**
   * The Task the write is for, stamped on the items it creates. An existing
   * item keeps its own.
   */
  spawnedByTaskId?: UuidV7;
};

const requireUpsertWorkItemsProjectPermission = async (
  input: UpsertWorkItemsInput,
  { userAuthz, dbExecutor }: UpsertWorkItemsDeps,
): Promise<void> => {
  const projectIds = [
    ...new Set(
      upsertWorkItemsInputSchema
        .parse(input)
        .map((workItem) => workItem.projectId),
    ),
  ];

  for (const projectId of projectIds) {
    await userAuthz.requireProjectPermission({
      projectId,
      permission: "work-items:write",
      dbExecutor,
    });
  }
};

/**
 * `upsertWorkItems` without its permission check, for a caller that has
 * already checked `userAuthz` holds `work-items:write` on every item's
 * project in this transaction.
 */
export const executeUpsertWorkItems = async (
  input: UpsertWorkItemsInput,
  deps: UpsertWorkItemsDeps,
  options: UpsertWorkItemsOptions = {},
): Promise<WorkItemContract[]> => {
  const { userAuthz, workItemRepo, timeProvider, dbExecutor } = deps;
  const parsedInput = upsertWorkItemsInputSchema.parse(input);
  const now = timeProvider.now();
  const dedupedWorkItems = buildUpsertCandidates(
    parsedInput,
    now,
    userAuthz.actorId,
    options.spawnedByTaskId,
  );
  const existingWorkItems = await workItemRepo.loadManyByPlatformIdentities(
    dedupedWorkItems.map((workItem) => getWorkItemSourceIdentity(workItem)),
    dbExecutor,
  );
  const existingWorkItemsBySourceIdentity = new Map(
    existingWorkItems.map((workItem) => [
      sourceIdentityKeyOf(workItem),
      workItem,
    ]),
  );
  const dedupedWorkItemsWithPreservedParent = preserveStoredParentAndLabels(
    parsedInput,
    dedupedWorkItems,
    existingWorkItemsBySourceIdentity,
  );
  const savedWorkItems = options.onlyIfSourceNewer
    ? await workItemRepo.saveManyIfSourceNewer(
        dedupedWorkItemsWithPreservedParent,
        dbExecutor,
      )
    : await workItemRepo.saveMany(
        dedupedWorkItemsWithPreservedParent,
        dbExecutor,
      );
  const persistedWorkItems = await applySyncedStateChanges(
    savedWorkItems,
    dedupedWorkItemsWithPreservedParent,
    existingWorkItemsBySourceIdentity,
    deps,
  );
  await tellUpsertedWorkItemEvents(
    persistedWorkItems,
    existingWorkItemsBySourceIdentity,
    deps.workItemEvents,
    dbExecutor ?? getDb(),
  );
  const persistedWorkItemBySourceIdentity = new Map(
    persistedWorkItems.map((workItem) => [
      sourceIdentityKeyOf(workItem),
      workItem,
    ]),
  );

  return parsedInput.flatMap((workItem) => {
    const sourceIdentityKey = sourceIdentityKeyOf(workItem);
    const persistedWorkItem =
      persistedWorkItemBySourceIdentity.get(sourceIdentityKey);

    if (persistedWorkItem) {
      return [workItemEntityToContract(persistedWorkItem)];
    }

    if (options.onlyIfSourceNewer) {
      return [];
    }

    throw new PersistenceError(
      `Failed to persist work item ${sourceIdentityKey}`,
      "WORK_ITEM_PERSIST_FAILED",
    );
  });
};

/**
 * `executeUpsertWorkItems` with `onlyIfSourceNewer`, for a caller that has
 * checked `work-items:write` and already read the stored items with
 * `loadSourceIdentitiesByPlatformIdentities`. Items whose `sourceUpdatedAt`
 * isn't newer than the stored one are dropped before writing, and nothing is
 * written when none is left; the write's atomic guard still holds for the
 * rest. Returns only each written item's identity, state and labels, in input
 * order; the events and source closes and reopens are the full upsert's.
 */
export const upsertWorkItemsIfSourceNewer = async (
  input: UpsertWorkItemsInput,
  existing: readonly WorkItemSourceState[],
  deps: UpsertWorkItemsDeps,
  options: { spawnedByTaskId?: UuidV7 } = {},
): Promise<SavedWorkItemSummary[]> => {
  const parsedInput = upsertWorkItemsInputSchema.parse(input);
  const existingBySourceIdentity = new Map(
    existing.map((workItem) => [sourceIdentityKeyOf(workItem), workItem]),
  );
  const toWrite = preserveStoredParentAndLabels(
    parsedInput,
    buildUpsertCandidates(
      parsedInput,
      deps.timeProvider.now(),
      deps.userAuthz.actorId,
      options.spawnedByTaskId,
    ),
    existingBySourceIdentity,
  ).filter((candidate) => {
    const stored = existingBySourceIdentity.get(sourceIdentityKeyOf(candidate));
    return !stored || isSourceNewer(candidate, stored);
  });
  if (toWrite.length === 0) {
    return [];
  }

  const saved = await deps.workItemRepo.saveManyIfSourceNewerReturningSummaries(
    toWrite,
    deps.dbExecutor,
  );
  const persisted = await applySyncedStateChangesToSummaries(
    saved,
    toWrite,
    existingBySourceIdentity,
    deps,
  );
  await tellUpsertedWorkItemEvents(
    persisted,
    existingBySourceIdentity,
    deps.workItemEvents,
    deps.dbExecutor ?? getDb(),
  );
  return persisted;
};

/**
 * The one front door for sync writes to work items: every integration path
 * (poll sync, the GitHub issue webhook, the bulk upsert API) persists through
 * here, so the work item events (created, labels added, readiness; closes and
 * reopens through `setWorkItemState`) fire once for every write.
 */
export const upsertWorkItems = async (
  input: UpsertWorkItemsInput,
  deps: UpsertWorkItemsDeps,
  options: UpsertWorkItemsOptions = {},
): Promise<WorkItemContract[]> => {
  await requireUpsertWorkItemsProjectPermission(input, deps);
  return await executeUpsertWorkItems(input, deps, options);
};

export const upsertWorkItem = async (
  input: UpsertWorkItemInput,
  deps: UpsertWorkItemsDeps,
): Promise<WorkItemContract> => {
  const resultArr = await upsertWorkItems([input], deps);

  const result = resultArr[0];
  if (!result) {
    throw new InvariantViolationError(
      "Upserted work item not found in result",
      "UPSERTED_WORK_ITEM_MISSING",
    );
  }

  return result;
};
