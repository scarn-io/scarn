import { parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { StoredReadResult } from "@scarn/core/lib/db/stored-json";
import type {
  InboundEventDispatch,
  StoredInboundEvent,
} from "../../inbound-events/application/inbound-event-repo";
import { readStoredInboundEventPayload } from "../../inbound-events/contracts/inbound-event-payload-stored";
import type {
  SlackInboundEvent,
  SlackInboundEventStatus,
} from "../domain/slack-inbound-event";

/**
 * A dispatch's outcome as the event's status, the way a GitHub delivery's
 * dispatches read: a run created, held or not, is `started`; a held
 * dispatch without a run, or a skipped one (`concurrency_full`), is
 * `ignored`; a failed one is `rejected`.
 */
const statusOfDispatch = (
  dispatch: Pick<InboundEventDispatch, "outcome"> & {
    pipelineRunId: string | null;
  },
): SlackInboundEventStatus => {
  switch (dispatch.outcome) {
    case "started":
      return "started";
    case "held":
      return dispatch.pipelineRunId ? "started" : "ignored";
    case "failed":
      return "rejected";
    case "skipped":
      return "ignored";
  }
};

/**
 * Read compatibility for Slack history; processing writes only neutral inbox
 * decisions. An event without a dispatch (`no_rule`, `no_matching_project`)
 * is `ignored`.
 */
export const slackInboundEventFromRow = (
  row: Omit<StoredInboundEvent, "id"> & { id: string },
  dispatch?: Pick<InboundEventDispatch, "outcome" | "reason"> & {
    taskId: string | null;
    pipelineRunId: string | null;
    ruleKey?: string | null;
  },
): StoredReadResult<SlackInboundEvent> => {
  const read = readStoredInboundEventPayload(row.schemaVersion, row);
  if (!read.success)
    return { success: false, reason: `payload_json: ${read.reason}` };
  if (read.value.source !== "slack")
    return { success: false, reason: "payload_json: not a Slack event" };
  const payload = read.value.payload;
  if (payload.teamId === null)
    return { success: false, reason: "payload_json: missing Slack teamId" };
  let status: SlackInboundEventStatus =
    row.status === "processed" ? "ignored" : row.status;
  if (
    row.status === "processed" &&
    !dispatch &&
    row.reason === "empty_request"
  ) {
    status = "rejected";
  }
  if (row.status === "processed" && dispatch) {
    status = statusOfDispatch(dispatch);
  }
  return {
    success: true,
    value: {
      id: parseUuidV7(row.id),
      eventId: row.externalId,
      teamId: payload.teamId,
      slackUserId: payload.slackUserId,
      type: row.type,
      payload: {
        type: payload.type,
        channel: payload.channel,
        ts: payload.ts,
        threadTs: payload.threadTs,
        text: payload.text,
        user: payload.user,
        botId: payload.botId,
        eventTs: payload.eventTs,
        revokedBotUserIds: payload.revokedBotUserIds,
        ...(payload.raw === undefined ? {} : { raw: payload.raw }),
      },
      status,
      reason: row.reason,
      taskId: dispatch?.taskId ? parseUuidV7(dispatch.taskId) : null,
      pipelineRunId: dispatch?.pipelineRunId
        ? parseUuidV7(dispatch.pipelineRunId)
        : null,
      receivedAt: row.receivedAt,
      processedAt: row.processedAt,
    },
  };
};
