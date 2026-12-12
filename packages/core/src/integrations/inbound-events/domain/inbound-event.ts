import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { StoredSlackEventPayload } from "../../slack-events/contracts/slack-event-payload-stored";
import type { StoredGitHubEventPayload } from "../../github-events/contracts/github-event-payload-stored";

export const INBOUND_EVENT_STATUSES = [
  "received",
  "processed",
  "failed",
] as const;

export type InboundEventStatus = (typeof INBOUND_EVENT_STATUSES)[number];
export type InboundEventSource = "slack" | "github";

export type InboundEventPayload = {
  source: "slack";
  payload: StoredSlackEventPayload;
} | {
  source: "github";
  payload: StoredGitHubEventPayload;
};

/** A durable delivery; dispatch outcomes belong to its child dispatches. */
export type InboundEvent = InboundEventPayload & {
  id: UuidV7;
  externalId: string;
  type: string;
  status: InboundEventStatus;
  reason: string | null;
  receivedAt: Date;
  processedAt: Date | null;
};
