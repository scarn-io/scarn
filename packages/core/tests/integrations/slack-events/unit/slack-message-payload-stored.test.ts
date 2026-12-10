import { describe, expect, test } from "bun:test";
import {
  CURRENT_SLACK_MESSAGE_PAYLOAD_SCHEMA_VERSION,
  readStoredSlackMessagePayload,
  slackMessageDedupeKey,
  slackMessageOrderingKey,
} from "@/integrations/slack-events/contracts/slack-message-payload-stored";
import { readStoredSlackMessageResult } from "@/integrations/slack-events/contracts/slack-message-result-stored";
import v1Ack from "../fixtures/v1-slack-message-ack.json";
import v1AckWithMention from "../fixtures/v1-slack-message-ack-with-mention.json";
import v1Answer from "../fixtures/v1-slack-message-answer.json";
import v1Cancelled from "../fixtures/v1-slack-message-cancelled.json";
import v1Ephemeral from "../fixtures/v1-slack-message-ephemeral.json";
import v1Reaction from "../fixtures/v1-slack-message-reaction.json";

describe("readStoredSlackMessagePayload", () => {
  test("reads the v1 fixtures", () => {
    expect(v1Ack.schemaVersion).toBe(
      CURRENT_SLACK_MESSAGE_PAYLOAD_SCHEMA_VERSION,
    );
    expect(readStoredSlackMessagePayload(1, v1Ack)).toEqual({
      success: true,
      value: { ...v1Ack.payloadJson, mentionTs: null } as never,
    });
    for (const fixture of [
      v1AckWithMention,
      v1Answer,
      v1Cancelled,
      v1Reaction,
    ]) {
      expect(readStoredSlackMessagePayload(1, fixture)).toEqual({
        success: true,
        value: fixture.payloadJson as never,
      });
    }
    expect(readStoredSlackMessagePayload(1, v1Ephemeral)).toEqual({
      success: true,
      value: v1Ephemeral.payloadJson as never,
    });
  });

  test("an ephemeral without a subject reads it as null", () => {
    const withoutSubject: Record<string, unknown> = {
      ...v1Ephemeral.payloadJson,
    };
    delete withoutSubject["subject"];
    const read = readStoredSlackMessagePayload(1, {
      payloadJson: withoutSubject,
    });
    expect(read.success && read.value).toEqual({
      ...withoutSubject,
      subject: null,
    } as never);
  });

  test("a cancel without a canceller reads it as null", () => {
    const withoutBy: Record<string, unknown> = { ...v1Cancelled.payloadJson };
    delete withoutBy["byUserId"];
    const read = readStoredSlackMessagePayload(1, { payloadJson: withoutBy });
    expect(read.success && read.value).toEqual({
      ...withoutBy,
      byUserId: null,
    } as never);
  });

  test("a reaction without the mention's ts is unreadable", () => {
    const withoutTs: Record<string, unknown> = { ...v1Reaction.payloadJson };
    delete withoutTs["mentionTs"];
    expect(
      readStoredSlackMessagePayload(1, { payloadJson: withoutTs }).success,
    ).toBe(false);
  });

  test("an unknown version, kind or reason is unreadable", () => {
    expect(readStoredSlackMessagePayload(2, v1Ack).success).toBe(false);
    expect(
      readStoredSlackMessagePayload(1, {
        payloadJson: { ...v1Ack.payloadJson, kind: "edit" },
      }).success,
    ).toBe(false);
    expect(
      readStoredSlackMessagePayload(1, {
        payloadJson: { ...v1Ephemeral.payloadJson, reason: "nope" },
      }).success,
    ).toBe(false);
  });

  test("reads a sent message's result", () => {
    expect(
      readStoredSlackMessageResult(1, { resultJson: { ts: "1.2" } }),
    ).toEqual({ success: true, value: { ts: "1.2" } });
  });
});

describe("slack message keys", () => {
  test("dedupes on kind and ref, orders per thread", () => {
    expect(
      slackMessageDedupeKey({
        kind: "ack",
        installationId: "i",
        channelId: "C1",
        threadTs: "1.0",
        ref: "task-1",
        mentionTs: "1.0",
      }),
    ).toBe("ack:task-1");
    expect(
      slackMessageOrderingKey({
        teamId: "T1",
        channelId: "C1",
        threadTs: "1.0",
      }),
    ).toBe("slack:T1:C1:1.0");
  });
});
