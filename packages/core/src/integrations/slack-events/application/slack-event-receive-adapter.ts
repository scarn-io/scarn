import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { StoredInboundEvent } from "../../inbound-events/application/inbound-event-repo";
import type { InboundEventReceiveAdapter } from "../../inbound-events/application/receive-inbound-event";
import { parseSlackEventBody } from "../contracts/slack-event-envelope";
import { CURRENT_SLACK_EVENT_PAYLOAD_SCHEMA_VERSION } from "../contracts/slack-event-payload-stored";
import {
  receiveSlackInboundEvent,
  type SlackInboundEvent,
} from "../domain/slack-inbound-event";
import { type SlackEventPayload } from "../contracts/slack-event-payload";
import { verifySlackSignature } from "../domain/verify-slack-signature";

export type SlackEventReceipt = {
  eventId: string;
  teamId: string;
  payload: SlackEventPayload;
};

export const slackEventToStored = (
  event: SlackInboundEvent,
): StoredInboundEvent => ({
  id: event.id,
  source: "slack",
  externalId: event.eventId,
  type: event.type,
  schemaVersion: CURRENT_SLACK_EVENT_PAYLOAD_SCHEMA_VERSION,
  payloadJson: {
    ...event.payload,
    teamId: event.teamId,
    slackUserId: event.slackUserId,
    senderName: null,
  },
  status: event.status === "received" || event.status === "failed"
    ? event.status
    : "processed",
  reason: event.reason,
  receivedAt: event.receivedAt,
  processedAt: event.processedAt,
});

export const createSlackEventReceiveAdapter = (deps: {
  signingSecret: string;
  timeProvider: TimeProvider;
}): InboundEventReceiveAdapter<
  {
    rawBody: string;
    timestampHeader: string | null;
    signatureHeader: string | null;
  },
  string,
  SlackEventReceipt,
  Response
> => ({
  verify(input) {
    const signature = verifySlackSignature({
      ...input,
      signingSecret: deps.signingSecret,
      now: deps.timeProvider.now(),
    });
    return signature.valid
      ? { kind: "accepted", value: input.rawBody }
      : {
          kind: "reply",
          reply: Response.json({ error: signature.reason }, { status: 401 }),
        };
  },
  identify(rawBody) {
    const parsed = parseSlackEventBody(rawBody);
    if (parsed.kind === "invalid") {
      return {
        kind: "reply",
        reply: Response.json({ error: "invalid_body" }, { status: 400 }),
      };
    }
    if (parsed.kind === "unsupported") {
      return { kind: "reply", reply: Response.json({ ok: true }) };
    }
    const { envelope } = parsed;
    if (envelope.type === "url_verification") {
      return {
        kind: "reply",
        reply: Response.json({ challenge: envelope.challenge }),
      };
    }
    return {
      kind: "accepted",
      value: {
        eventId: envelope.event_id,
        teamId: envelope.team_id,
        payload: envelope.event,
      },
    };
  },
  toStored: (event, receivedAt) =>
    slackEventToStored(receiveSlackInboundEvent({ ...event, receivedAt })),
});
