import { createUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { Outbox } from "@scarn/core/lib/outbox/outbox";
import {
  EVENT_OWNER_WAKEUP_TOPIC,
  CONVERSATION_TURN_WAKEUP_TOPIC,
  GROUP_SLOT_WAKEUP_TOPIC,
  type GroupSlotWakeup,
  type ConversationTurnWakeup,
  type EventOwnerWakeup,
} from "../contracts/event-owner-wakeup-stored";

/** Each release needs its own durable message; an old, sent wakeup cannot dedupe a new release. */
export const enqueueEventOwnerWakeup = async (
  owner: EventOwnerWakeup,
  deps: { outbox: Pick<Outbox, "enqueue"> },
  tx: DbExecutor,
  dedupeKey: string = createUuidV7(),
): Promise<void> => {
  await tx.transaction(async (savepoint) => {
    await deps.outbox.enqueue(savepoint, {
      topic: EVENT_OWNER_WAKEUP_TOPIC,
      dedupeKey,
      projectId: owner.projectId,
      payload: owner,
    });
  });
};

export const enqueueGroupSlotWakeup = async (
  group: GroupSlotWakeup,
  deps: { outbox: Pick<Outbox, "enqueue"> },
  tx: DbExecutor,
): Promise<void> => {
  await tx.transaction(async (savepoint) => {
    await deps.outbox.enqueue(savepoint, {
      topic: GROUP_SLOT_WAKEUP_TOPIC,
      dedupeKey: createUuidV7(),
      projectId: group.projectId,
      payload: group,
    });
  });
};

export const enqueueConversationTurnWakeup = async (
  conversation: ConversationTurnWakeup,
  deps: { outbox: Pick<Outbox, "enqueue"> },
  tx: DbExecutor,
  dedupeKey: string = createUuidV7(),
): Promise<void> => {
  await tx.transaction(async (savepoint) => {
    await deps.outbox.enqueue(savepoint, {
      topic: CONVERSATION_TURN_WAKEUP_TOPIC,
      dedupeKey,
      projectId: conversation.projectId,
      payload: conversation,
    });
  });
};
