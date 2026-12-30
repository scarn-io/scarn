import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { upsertWorkItemInputToCreateWorkItemProps } from "./work-item-contract-mapper";
import type {
  UpsertWorkItemsInput,
  upsertWorkItemsInputSchema,
} from "../contracts/work-item-contracts";
import { WorkItemEntity } from "../domain/work-item-entity";
import type { WorkItemId } from "../contracts/work-item-id";
import type { WorkItemPlatform } from "../contracts/work-item-platform";

/**
 * Turns a sync upsert's parsed input into the entities it writes: one per
 * source identity (the last input wins), each existing one carrying its
 * stored parent forward, and its stored labels when the input leaves
 * `labels` out.
 */

export type ParsedUpsertWorkItemsInput = ReturnType<
  typeof upsertWorkItemsInputSchema.parse
>;

export const getWorkItemSourceIdentity = (workItem: {
  projectId: UuidV7;
  platform: WorkItemPlatform;
  platformKey: string;
}) => ({
  projectId: workItem.projectId,
  platform: workItem.platform,
  sourceIdentity: workItem.platformKey,
});

export const toSourceIdentityKey = (workItem: {
  projectId: UuidV7;
  platform: WorkItemPlatform;
  sourceIdentity: string;
}) => `${workItem.projectId}:${workItem.platform}:${workItem.sourceIdentity}`;

export const sourceIdentityKeyOf = (workItem: {
  projectId: UuidV7;
  platform: WorkItemPlatform;
  platformKey: string;
}) => toSourceIdentityKey(getWorkItemSourceIdentity(workItem));

const buildUpsertWorkItem = (
  input: UpsertWorkItemsInput[number],
  now: Date,
  createdByUserId: UuidV7,
  spawnedByTaskId: UuidV7 | undefined,
): WorkItemEntity => {
  const createWorkItemProps = upsertWorkItemInputToCreateWorkItemProps(input);

  return WorkItemEntity.rehydrate({
    ...WorkItemEntity.create({
      ...createWorkItemProps,
      createdByUserId,
      spawnedByTaskId,
    }).toJSON(),
    createdAt: now,
    updatedAt: now,
  });
};

/** One upsert entity per source identity, before anything stored is known. */
export const buildUpsertCandidates = (
  parsedInput: ParsedUpsertWorkItemsInput,
  now: Date,
  createdByUserId: UuidV7,
  spawnedByTaskId: UuidV7 | undefined,
): WorkItemEntity[] =>
  Array.from(
    new Map(
      parsedInput.map((input) => {
        const workItem = buildUpsertWorkItem(
          input,
          now,
          createdByUserId,
          spawnedByTaskId,
        );
        return [sourceIdentityKeyOf(workItem), workItem] as const;
      }),
    ).values(),
  );

/**
 * Ingestion payloads have no concept of Scarn's parent/child hierarchy
 * (Decision 10 in `docs/work-item-relationships-plan.md`), so each existing
 * item's `parentWorkItemId` is carried onto its candidate; otherwise
 * re-syncing from GitHub/Jira/Linear would silently clear a relationship a
 * user set through the product. New items stay parentless. An input that
 * leaves `labels` out keeps the existing item's labels the same way.
 */
export const preserveStoredParentAndLabels = (
  parsedInput: ParsedUpsertWorkItemsInput,
  candidates: WorkItemEntity[],
  existingBySourceIdentity: ReadonlyMap<
    string,
    { parentWorkItemId: WorkItemId | null; labels: readonly string[] }
  >,
): WorkItemEntity[] => {
  const inputsWithLabels = new Set(
    Array.from(
      new Map(
        parsedInput.map((workItem) => [
          sourceIdentityKeyOf(workItem),
          workItem.labels !== undefined,
        ]),
      ),
    )
      .filter(([, hasLabels]) => hasLabels)
      .map(([key]) => key),
  );

  return candidates.map((workItem) => {
    const key = sourceIdentityKeyOf(workItem);
    const existing = existingBySourceIdentity.get(key);

    return existing
      ? WorkItemEntity.rehydrate({
          ...workItem.toJSON(),
          parentWorkItemId: existing.parentWorkItemId,
          labels: inputsWithLabels.has(key) ? workItem.labels : existing.labels,
        })
      : workItem;
  });
};
