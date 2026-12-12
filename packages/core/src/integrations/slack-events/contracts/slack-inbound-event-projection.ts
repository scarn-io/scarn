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

/** Read compatibility for Slack history; processing writes only neutral inbox decisions. */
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
    switch (dispatch.outcome) {
      case "started":
        status = "started";
        break;
      case "held":
        status =
          dispatch.reason === "run_held"
            ? dispatch.ruleKey
              ? "started"
              : "ignored"
            : "followed_up";
        break;
      case "failed":
        status = "rejected";
        break;
      case "skipped":
        status = "ignored";
        break;
    }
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
