import type { StoredReadResult } from "@scarn/core/lib/db/stored-json";
import {
  readStoredSlackEventPayload,
  type StoredSlackEventPayloadColumns,
} from "../../slack-events/contracts/slack-event-payload-stored";
import type { InboundEventPayload } from "../domain/inbound-event";
import { readStoredGitHubEventPayload } from "../../github-events/contracts/github-event-payload-stored";

/** Source-local schema versions; unknown sources are unreadable, not Slack. */
export const readStoredInboundEventPayload = (
  schemaVersion: number,
  columns: StoredSlackEventPayloadColumns & { source: string },
): StoredReadResult<InboundEventPayload> => {
  switch (columns.source) {
    case "github": {
      const read = readStoredGitHubEventPayload(schemaVersion, columns);
      return read.success
        ? { success: true, value: { source: "github", payload: read.value } }
        : read;
    }
    case "slack": {
      const read = readStoredSlackEventPayload(schemaVersion, columns);
      return read.success
        ? { success: true, value: { source: "slack", payload: read.value } }
        : read;
    }
    default:
      return { success: false, reason: "unknown inbound event source" };
  }
};
