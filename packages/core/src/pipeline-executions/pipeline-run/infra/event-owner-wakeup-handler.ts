import { getDb } from "@scarn/core/lib/db";
import type { DbTransaction } from "@scarn/core/lib/db/db-executor";
import type { OutboxHandler } from "@scarn/core/lib/outbox/outbox-handler";
import {
  EVENT_OWNER_WAKEUP_TOPIC,
  CONVERSATION_TURN_WAKEUP_TOPIC,
  GROUP_SLOT_WAKEUP_TOPIC,
  readStoredGroupSlotWakeup,
  type GroupSlotWakeup,
  readStoredConversationTurnWakeup,
  readStoredEventOwnerWakeup,
  readStoredEventOwnerWakeupResult,
  type EventOwnerWakeup,
  type ConversationTurnWakeup,
} from "../contracts/event-owner-wakeup-stored";
import { lockEventRuleAdmission } from "./event-rule-admission-queries";

export type EventOwnerScheduler = (
  owner: EventOwnerWakeup,
  tx: DbTransaction,
) => Promise<undefined | (() => Promise<void>)>;

/** Replays are safe: the scheduler rechecks occupancy and eligibility under the owner mutex. */
export const createEventOwnerWakeupHandler = (
  getScheduler: () => EventOwnerScheduler,
): OutboxHandler<EventOwnerWakeup, { drained: true }> => ({
  topic: EVENT_OWNER_WAKEUP_TOPIC,
  schemaVersion: 1,
  payload: readStoredEventOwnerWakeup,
  result: readStoredEventOwnerWakeupResult,
  policy: {
    maxAgeMs: 30 * 24 * 60 * 60 * 1000,
    maxAttempts: 1000,
    leaseForMs: 60_000,
    retryOnUnknownOutcome: "always",
    concurrency: 5,
  },
  async send(owner) {
    const afterCommit = await getDb().transaction(async (tx) => {
      await lockEventRuleAdmission(owner, tx);
      return getScheduler()(owner, tx);
    });
    await afterCommit?.();
    return { kind: "sent", result: { drained: true } };
  },
});

/** Failed startup releases reservations but must not promote foreign groups under its owner mutex. */
export const createGroupSlotWakeupHandler = (
  release: (group: GroupSlotWakeup, tx: DbTransaction) => Promise<void>,
): OutboxHandler<GroupSlotWakeup, { drained: true }> => ({
  topic: GROUP_SLOT_WAKEUP_TOPIC,
  schemaVersion: 1,
  payload: readStoredGroupSlotWakeup,
  result: readStoredEventOwnerWakeupResult,
  policy: {
    maxAgeMs: 30 * 24 * 60 * 60 * 1000,
    maxAttempts: 1000,
    leaseForMs: 60_000,
    retryOnUnknownOutcome: "always",
    concurrency: 5,
  },
  async send(group) {
    await getDb().transaction((tx) => release(group, tx));
    return { kind: "sent", result: { drained: true } };
  },
});

/** A skipped intent can expose a non-event visit; hand it off without retaining the old owner. */
export const createConversationTurnWakeupHandler = (
  getScheduler: () => (
    conversation: ConversationTurnWakeup,
    tx: DbTransaction,
  ) => Promise<undefined | (() => Promise<void>)>,
): OutboxHandler<ConversationTurnWakeup, { drained: true }> => ({
  topic: CONVERSATION_TURN_WAKEUP_TOPIC,
  schemaVersion: 1,
  payload: readStoredConversationTurnWakeup,
  result: readStoredEventOwnerWakeupResult,
  policy: {
    maxAgeMs: 30 * 24 * 60 * 60 * 1000,
    maxAttempts: 1000,
    leaseForMs: 60_000,
    retryOnUnknownOutcome: "always",
    concurrency: 5,
  },
  async send(conversation) {
    const afterCommit = await getDb().transaction((tx) =>
      getScheduler()(conversation, tx),
    );
    await afterCommit?.();
    return { kind: "sent", result: { drained: true } };
  },
});
