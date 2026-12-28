import { z } from "zod";
import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";
import { createStoredReader } from "@scarn/core/lib/db/stored-json";
import type {
  StoredOutboxPayloadColumns,
  StoredOutboxResultColumns,
} from "@scarn/core/lib/outbox/outbox-handler";

export const EVENT_OWNER_WAKEUP_TOPIC = "event-owner.wakeup";
export const CONVERSATION_TURN_WAKEUP_TOPIC = "conversation-turn.wakeup";
export const GROUP_SLOT_WAKEUP_TOPIC = "group-slot.wakeup";

const payloadSchema = z.object({
  projectId: uuidV7Schema,
  eventRuleId: uuidV7Schema,
  scope: z.string().default(""),
});

export type EventOwnerWakeup = z.output<typeof payloadSchema>;

const conversationPayloadSchema = z.object({
  projectId: uuidV7Schema,
  conversationId: uuidV7Schema,
});

export type ConversationTurnWakeup = z.infer<typeof conversationPayloadSchema>;

const groupPayloadSchema = z.object({
  projectId: uuidV7Schema,
  concurrencyGroupId: uuidV7Schema,
  scope: z.string(),
});

export type GroupSlotWakeup = z.infer<typeof groupPayloadSchema>;

export const readStoredGroupSlotWakeup = createStoredReader<
  StoredOutboxPayloadColumns,
  GroupSlotWakeup,
  1
>({
  current: 1,
  byVersion: {
    1: (columns) => groupPayloadSchema.safeParse(columns.payloadJson),
  },
});

export const readStoredConversationTurnWakeup = createStoredReader<
  StoredOutboxPayloadColumns,
  ConversationTurnWakeup,
  1
>({
  current: 1,
  byVersion: {
    1: (columns) => conversationPayloadSchema.safeParse(columns.payloadJson),
  },
});

export const readStoredEventOwnerWakeup = createStoredReader<
  StoredOutboxPayloadColumns,
  EventOwnerWakeup,
  1
>({
  current: 1,
  byVersion: {
    1: (columns) => payloadSchema.safeParse(columns.payloadJson),
  },
});

const resultSchema = z.object({ drained: z.literal(true) });

export const readStoredEventOwnerWakeupResult = createStoredReader<
  StoredOutboxResultColumns,
  z.infer<typeof resultSchema>,
  1
>({
  current: 1,
  byVersion: {
    1: (columns) => resultSchema.safeParse(columns.resultJson),
  },
});
