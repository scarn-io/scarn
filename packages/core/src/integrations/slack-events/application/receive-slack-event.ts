import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import {
  receiveSlackInboundEvent,
  type SlackEventPayload,
} from "../domain/slack-inbound-event";
import type { SlackInboundEventRepo } from "./slack-inbound-event-repo";

export type ReceiveSlackEventResult =
  { outcome: "stored"; id: UuidV7 } | { outcome: "duplicate" };

/**
 * Stores a verified event callback in the inbox. A delivery whose
 * `eventId` is already stored (Slack retried it) is a duplicate and writes
 * nothing. Processing happens afterwards, off the response path.
 */
export const receiveSlackEvent = async (
  input: { eventId: string; teamId: string; payload: SlackEventPayload },
  deps: {
    slackInboundEventRepo: SlackInboundEventRepo;
    timeProvider: TimeProvider;
  },
): Promise<ReceiveSlackEventResult> => {
  const event = receiveSlackInboundEvent({
    ...input,
    receivedAt: deps.timeProvider.now(),
  });
  const stored = await deps.slackInboundEventRepo.insertIfNew(event);
  return stored
    ? { outcome: "stored", id: event.id }
    : { outcome: "duplicate" };
};
