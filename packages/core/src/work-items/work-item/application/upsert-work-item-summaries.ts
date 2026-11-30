import { WorkItemEntity } from "../domain/work-item-entity";
import {
  setWorkItemState,
  type SetWorkItemStateDeps,
} from "./set-work-item-state";
import { sourceIdentityKeyOf } from "./upsert-work-item-candidates";
import type {
  SavedWorkItemSummary,
  WorkItemSourceState,
} from "./work-item-source-state";

/**
 * Whether the `sourceUpdatedAt` guard in `saveManyIfSourceNewer` would let
 * `candidate` overwrite `stored`: it is strictly newer, or nothing was
 * stored.
 */
export const isSourceNewer = (
  candidate: WorkItemEntity,
  stored: WorkItemSourceState,
): boolean =>
  stored.sourceUpdatedAt === null ||
  (candidate.sourceUpdatedAt !== null &&
    candidate.sourceUpdatedAt > stored.sourceUpdatedAt);

/**
 * The stored item as `setWorkItemState` sees it: the candidate written over
 * it, at the state it still holds. `setStateMany` writes only state and
 * closure, so the rest only has to be a valid entity.
 */
const atStoredState = (
  candidate: WorkItemEntity,
  saved: SavedWorkItemSummary,
): WorkItemEntity =>
  WorkItemEntity.rehydrate({
    ...candidate.toJSON(),
    id: saved.id,
    state: saved.state,
    closure: null,
  });

/**
 * `applySyncedStateChanges` for an upsert that wrote only summaries: closes
 * or reopens each existing item whose source state differs from the stored
 * one, and returns the summaries in `candidates` order with their final
 * state.
 */
export const applySyncedStateChangesToSummaries = async (
  saved: SavedWorkItemSummary[],
  candidates: readonly WorkItemEntity[],
  existingBySourceIdentity: ReadonlyMap<string, WorkItemSourceState>,
  deps: SetWorkItemStateDeps,
): Promise<SavedWorkItemSummary[]> => {
  const candidateBySourceIdentity = new Map(
    candidates.map((workItem) => [sourceIdentityKeyOf(workItem), workItem]),
  );
  const order = new Map(
    candidates.map((workItem, index) => [sourceIdentityKeyOf(workItem), index]),
  );
  const toClose: WorkItemEntity[] = [];
  const toReopen: WorkItemEntity[] = [];
  for (const workItem of saved) {
    const key = sourceIdentityKeyOf(workItem);
    const candidate = candidateBySourceIdentity.get(key);
    if (
      !candidate ||
      !existingBySourceIdentity.has(key) ||
      candidate.state === workItem.state
    ) {
      continue;
    }
    (candidate.state === "closed" ? toClose : toReopen).push(
      atStoredState(candidate, workItem),
    );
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
  const changedStateById = new Map(
    changed.map((workItem) => [workItem.id, workItem.state]),
  );

  return saved
    .map((workItem) => ({
      ...workItem,
      state: changedStateById.get(workItem.id) ?? workItem.state,
    }))
    .sort(
      (a, b) =>
        (order.get(sourceIdentityKeyOf(a)) ?? 0) -
        (order.get(sourceIdentityKeyOf(b)) ?? 0),
    );
};
