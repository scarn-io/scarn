import { describe, expect, test } from "bun:test";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import {
  CURRENT_SLACK_EVENT_PAYLOAD_SCHEMA_VERSION,
  readStoredSlackEventPayload,
} from "@/integrations/slack-events/contracts/slack-event-payload-stored";
import { parseSlackEventBody } from "@/integrations/slack-events/contracts/slack-event-envelope";
import { slackInboundEventFromRow } from "@/integrations/slack-events/application/slack-inbound-event-projection";
import type { inboundEvents } from "@/lib/db/schema";
import v1AppMention from "../fixtures/v1-app-mention.json";
import v2AppMention from "../fixtures/v2-app-mention.json";
import { readStoredInboundEventPayload } from "@/integrations/inbound-events/contracts/inbound-event-payload-stored";

type SlackInboundEventRow = typeof inboundEvents.$inferSelect;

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
  externalId: "Ev0EXAMPLE",
  source: "slack",
  type: "app_mention",
  schemaVersion: fixture.schemaVersion,
  payloadJson: fixture.payloadJson,
  status: "received",
  reason: null,
  receivedAt: new Date("2026-12-09T12:00:00Z"),
  processedAt: null,
});

describe("readStoredSlackEventPayload", () => {
  test("reads the v1 fixture", () => {
    expect(v2AppMention.schemaVersion).toBe(
      CURRENT_SLACK_EVENT_PAYLOAD_SCHEMA_VERSION,
    );
    expect(readStoredSlackEventPayload(1, v1AppMention)).toEqual({
      success: true,
      value: {
        ...expectedV1,
        teamId: null,
        slackUserId: "U0EXAMPLE2",
        senderName: null,
      },
    });
  });

  test("upgrades v1 metadata from legacy columns", () => {
    expect(
      readStoredSlackEventPayload(1, {
        ...v1AppMention,
        teamId: "T0EXAMPLE",
        slackUserId: null,
        senderName: "Example Sender",
      }),
    ).toEqual({
      success: true,
      value: { ...v2AppMention.payloadJson, slackUserId: null },
    });
  });

  test("reads v2 directly and through the compatibility row mapper", () => {
    expect(readStoredSlackEventPayload(2, v2AppMention)).toEqual({
      success: true,
      value: v2AppMention.payloadJson,
    });
    const read = slackInboundEventFromRow(row(v2AppMention));
    expect(read.success && read.value.payload).toEqual(expectedV1);
    expect(read.success && read.value.teamId).toBe("T0EXAMPLE");
  });

  test("dispatches the shared stored reader by source", () => {
    expect(
      readStoredInboundEventPayload(2, { ...v2AppMention, source: "slack" }),
    ).toEqual({
      success: true,
      value: { source: "slack", payload: v2AppMention.payloadJson },
    });
    expect(
      readStoredInboundEventPayload(2, { ...v2AppMention, source: "unknown" })
        .success,
    ).toBe(false);
  });

  test("a standalone v1 row without migrated team metadata is unreadable", () => {
    const read = slackInboundEventFromRow(row(v1AppMention));
    expect(read.success).toBe(false);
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
        teamId: null,
        slackUserId: null,
        senderName: null,
      },
    });
  });

  test("an unknown version or a broken document is unreadable", () => {
    const unknown = readStoredSlackEventPayload(3, v1AppMention);
    expect(unknown.success).toBe(false);
    expect(!unknown.success && unknown.reason).toContain("schema_version 3");
    expect(readStoredSlackEventPayload(2, v1AppMention).success).toBe(false);
    expect(
      readStoredSlackEventPayload(1, { payloadJson: { channel: 4 } }).success,
    ).toBe(false);
    expect(
      slackInboundEventFromRow(row({ schemaVersion: 1, payloadJson: [] }))
        .success,
    ).toBe(false);
  });

  test("what the route stores matches the fixture's shape, with the raw event", () => {
    const raw = {
      type: "app_mention",
      channel: "C0EXAMPLE1",
      ts: "1765300000.000100",
      thread_ts: "1765299000.000050",
      text: "<@U0SCARN> please summarise the open bugs",
      user: "U0EXAMPLE2",
      event_ts: "1765300000.000100",
      blocks: [{ type: "rich_text" }],
    };
    const parsed = parseSlackEventBody(
      JSON.stringify({
        type: "event_callback",
        team_id: "T0EXAMPLE",
        event_id: "Ev0EXAMPLE",
        event: raw,
      }),
    );
    expect(
      parsed.kind === "envelope" &&
        parsed.envelope.type === "event_callback" &&
        parsed.envelope.event,
    ).toEqual({ ...expectedV1, raw });
  });

  test("reads a v2 row's raw event when it has one", () => {
    const raw = { type: "app_mention", blocks: [{ type: "rich_text" }] };
    const read = readStoredSlackEventPayload(2, {
      payloadJson: { ...v2AppMention.payloadJson, raw },
    });
    expect(read.success && read.value.raw).toEqual(raw);
    const without = readStoredSlackEventPayload(2, {
      payloadJson: v2AppMention.payloadJson,
    });
    expect(without.success && "raw" in without.value).toBe(false);
  });
});
