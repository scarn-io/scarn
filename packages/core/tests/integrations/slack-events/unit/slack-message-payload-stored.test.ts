import { describe, expect, test } from "bun:test";
import {
  CURRENT_SLACK_MESSAGE_PAYLOAD_SCHEMA_VERSION,
  readStoredSlackMessagePayload,
  slackMessageDedupeKey,
  slackMessageOrderingKey,
} from "@/integrations/slack-events/contracts/slack-message-payload-stored";
import { readStoredSlackMessageResult } from "@/integrations/slack-events/contracts/slack-message-result-stored";
import v1Ephemeral from "../fixtures/v1-slack-message-ephemeral.json";
import v1Reaction from "../fixtures/v1-slack-message-reaction.json";
import v1RunAck from "../fixtures/v1-slack-message-run-ack.json";
import v1RunCancelled from "../fixtures/v1-slack-message-run-cancelled.json";
import v1RunFailed from "../fixtures/v1-slack-message-run-failed.json";
import v1RunReply from "../fixtures/v1-slack-message-run-reply.json";

describe("readStoredSlackMessagePayload", () => {
  test("reads the v1 fixtures", () => {
    expect(v1RunReply.schemaVersion).toBe(
      CURRENT_SLACK_MESSAGE_PAYLOAD_SCHEMA_VERSION,
    );
    for (const fixture of [
      v1Reaction,
      v1RunAck,
      v1RunReply,
      v1RunFailed,
      v1RunCancelled,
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

  test("a run's end without its completedAt is unreadable", () => {
    for (const fixture of [v1RunReply, v1RunFailed, v1RunCancelled]) {
      const withoutCompletedAt: Record<string, unknown> = {
        ...fixture.payloadJson,
      };
      delete withoutCompletedAt["completedAt"];
      expect(
        readStoredSlackMessagePayload(1, { payloadJson: withoutCompletedAt })
          .success,
      ).toBe(false);
    }
  });

  test("the chat kinds and refusal reasons v1 dropped are unreadable", () => {
    for (const kind of ["ack", "answer", "failed", "cancelled"]) {
      expect(
        readStoredSlackMessagePayload(1, {
          payloadJson: { ...v1Reaction.payloadJson, kind },
        }).success,
      ).toBe(false);
    }
    for (const reason of [
      "environment_invalid",
      "chat_config_invalid",
      "concurrency_group_full",
    ]) {
      expect(
        readStoredSlackMessagePayload(1, {
          payloadJson: { ...v1Ephemeral.payloadJson, reason },
        }).success,
      ).toBe(false);
    }
  });

  test("a reaction without the mention's ts is unreadable", () => {
    const withoutTs: Record<string, unknown> = { ...v1Reaction.payloadJson };
    delete withoutTs["mentionTs"];
    expect(
      readStoredSlackMessagePayload(1, { payloadJson: withoutTs }).success,
    ).toBe(false);
  });

  test("a run ack without held is unreadable", () => {
    const withoutHeld: Record<string, unknown> = { ...v1RunAck.payloadJson };
    delete withoutHeld["held"];
    expect(
      readStoredSlackMessagePayload(1, { payloadJson: withoutHeld }).success,
    ).toBe(false);
  });

  test("reads the pipeline path's refusal reasons", () => {
    for (const reason of ["no_rule", "start_failed", "thread_busy"]) {
      expect(
        readStoredSlackMessagePayload(1, {
          payloadJson: { ...v1Ephemeral.payloadJson, reason },
        }).success,
      ).toBe(true);
    }
  });

  test("an unknown version, kind or reason is unreadable", () => {
    expect(readStoredSlackMessagePayload(2, v1RunAck).success).toBe(false);
    expect(
      readStoredSlackMessagePayload(1, {
        payloadJson: { ...v1RunAck.payloadJson, kind: "edit" },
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
  test("dedupes on kind and ref, a run's end on its completion too, orders per thread", () => {
    const target = {
      installationId: "i",
      channelId: "C1",
      threadTs: "1.0",
      ref: "run-1",
    };
    expect(
      slackMessageDedupeKey({
        ...target,
        kind: "run_ack",
        mentionTs: "1.0",
        held: false,
      }),
    ).toBe("run_ack:run-1");
    expect(
      slackMessageDedupeKey({
        ...target,
        kind: "run_reply",
        completedAt: "2025-12-09T17:10:00.000Z",
      }),
    ).toBe("run_reply:run-1:2025-12-09T17:10:00.000Z");
    expect(
      slackMessageOrderingKey({
        teamId: "T1",
        channelId: "C1",
        threadTs: "1.0",
      }),
    ).toBe("slack:T1:C1:1.0");
  });
});
