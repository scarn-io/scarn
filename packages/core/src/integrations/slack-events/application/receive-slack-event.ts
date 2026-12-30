import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { InboundEventRepo } from "../../inbound-events/application/inbound-event-repo";
import {
  receiveInboundEvent,
  type ReceiveInboundEventResult,
} from "../../inbound-events/application/receive-inbound-event";
import { receiveSlackInboundEvent } from "../domain/slack-inbound-event";
import { type SlackEventPayload } from "../contracts/slack-event-payload";
import { slackEventToStored, type SlackEventReceipt } from "./slack-event-receive-adapter";

export type ReceiveSlackEventResult = ReceiveInboundEventResult<SlackEventReceipt>;

/**
 * Stores a verified event callback in the inbox. A delivery whose
 * `eventId` is already stored (Slack retried it) is a duplicate and writes
 * nothing. Processing happens afterwards, off the response path.
 */
export const receiveSlackEvent = async (
  input: { eventId: string; teamId: string; payload: SlackEventPayload },
  deps: {
    inboundEventRepo: Pick<InboundEventRepo, "insertIfNew">;
    timeProvider: TimeProvider;
  },
): Promise<ReceiveSlackEventResult> =>
  receiveInboundEvent(input, {
    ...deps,
    adapter: {
      verify: (value) => ({ kind: "accepted", value }),
      identify: (value) => ({ kind: "accepted", value }),
      toStored: (value, receivedAt) =>
        slackEventToStored(receiveSlackInboundEvent({ ...value, receivedAt })),
    },
  });
