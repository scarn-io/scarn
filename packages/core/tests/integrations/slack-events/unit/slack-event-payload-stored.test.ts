import { describe, expect, test } from "bun:test";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import {
  CURRENT_SLACK_EVENT_PAYLOAD_SCHEMA_VERSION,
  readStoredSlackEventPayload,
} from "@/integrations/slack-events/contracts/slack-event-payload-stored";
import { parseSlackEventBody } from "@/integrations/slack-events/contracts/slack-event-envelope";
import {
  slackInboundEventFromRow,
  type SlackInboundEventRow,
} from "@/integrations/slack-events/infra/drizzle-slack-inbound-event-repo";
import v1AppMention from "../fixtures/v1-app-mention.json";

const expectedV1 = {
  type: "app_mention",
  channel: "C0EXAMPLE1",
  ts: "1765300000.000100",
  threadTs: "1765299000.000050",
  text: "<@U0SCARN> please summarise the open bugs",
  user: "U0EXAMPLE2",
  botId: null,
  eventTs: "1765300000.000100",
  revokedBotUserIds: null,
};

const row = (fixture: {
  schemaVersion: number;
  payloadJson: unknown;
}): SlackInboundEventRow => ({
  id: createUuidV7(),
  eventId: "Ev0EXAMPLE",
  teamId: "T0EXAMPLE",
  slackUserId: "U0EXAMPLE2",
  senderName: null,
  type: "app_mention",
  schemaVersion: fixture.schemaVersion,
  payloadJson: fixture.payloadJson,
  status: "received",
  reason: null,
  taskId: null,
  pipelineRunId: null,
  alsoMatched: null,
  receivedAt: new Date("2026-12-09T12:00:00Z"),
  processedAt: null,
});

describe("readStoredSlackEventPayload", () => {
  test("reads the v1 fixture", () => {
    expect(v1AppMention.schemaVersion).toBe(
      CURRENT_SLACK_EVENT_PAYLOAD_SCHEMA_VERSION,
    );
    expect(readStoredSlackEventPayload(1, v1AppMention)).toEqual({
      success: true,
      value: expectedV1,
    });
  });

  test("reads the v1 fixture through the row mapper", () => {
    const read = slackInboundEventFromRow(row(v1AppMention));
    expect(read.success && read.value.payload).toEqual(expectedV1);
  });

  test("reads a document with optional fields absent", () => {
    expect(
      readStoredSlackEventPayload(1, {
        payloadJson: { type: "app_uninstalled", extra: true },
      }),
    ).toEqual({
      success: true,
      value: {
        type: "app_uninstalled",
        channel: null,
        ts: null,
        threadTs: null,
        text: null,
        user: null,
        botId: null,
        eventTs: null,
        revokedBotUserIds: null,
      },
    });
  });

  test("an unknown version or a broken document is unreadable", () => {
    const unknown = readStoredSlackEventPayload(2, v1AppMention);
    expect(unknown.success).toBe(false);
    expect(!unknown.success && unknown.reason).toContain("schema_version 2");
    expect(
      readStoredSlackEventPayload(1, { payloadJson: { channel: 4 } }).success,
    ).toBe(false);
    expect(
      slackInboundEventFromRow(row({ schemaVersion: 1, payloadJson: [] }))
        .success,
    ).toBe(false);
  });

  test("what the route stores matches the fixture's shape", () => {
    const parsed = parseSlackEventBody(
      JSON.stringify({
        type: "event_callback",
        team_id: "T0EXAMPLE",
        event_id: "Ev0EXAMPLE",
        event: {
          type: "app_mention",
          channel: "C0EXAMPLE1",
          ts: "1765300000.000100",
          thread_ts: "1765299000.000050",
          text: "<@U0SCARN> please summarise the open bugs",
          user: "U0EXAMPLE2",
          event_ts: "1765300000.000100",
          blocks: [{ type: "rich_text" }],
        },
      }),
    );
    expect(
      parsed.kind === "envelope" &&
        parsed.envelope.type === "event_callback" &&
        parsed.envelope.event,
    ).toEqual(expectedV1);
  });
});
