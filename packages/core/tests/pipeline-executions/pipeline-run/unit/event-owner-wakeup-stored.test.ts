import { describe, expect, test } from "bun:test";
import {
  readStoredEventOwnerWakeup,
  readStoredEventOwnerWakeupResult,
  readStoredConversationTurnWakeup,
  readStoredGroupSlotWakeup,
} from "@/pipeline-executions/pipeline-run/contracts/event-owner-wakeup-stored";
import payload from "../fixtures/event-owner-wakeup-v1.json";
import conversation from "../fixtures/conversation-turn-wakeup-v1.json";
import group from "../fixtures/group-slot-wakeup-v1.json";

describe("stored event owner wakeup", () => {
  test("reads the v1 scalar-ID golden fixture", () => {
    expect(
      readStoredEventOwnerWakeup(1, { payloadJson: payload }),
    ).toMatchObject({ success: true, value: payload });
    expect(
      readStoredEventOwnerWakeupResult(1, {
        resultJson: { drained: true },
      }),
    ).toEqual({ success: true, value: { drained: true } });
    expect(
      readStoredConversationTurnWakeup(1, { payloadJson: conversation }),
    ).toMatchObject({ success: true, value: conversation });
    expect(readStoredGroupSlotWakeup(1, { payloadJson: group })).toMatchObject({
      success: true,
      value: group,
    });
  });

  test("rejects unknown versions and invalid owner IDs", () => {
    expect(
      readStoredEventOwnerWakeup(2, { payloadJson: payload }).success,
    ).toBe(false);
    expect(
      readStoredEventOwnerWakeup(1, {
        payloadJson: { ...payload, eventRuleId: "not-an-id" },
      }).success,
    ).toBe(false);
    expect(
      readStoredConversationTurnWakeup(2, {
        payloadJson: conversation,
      }).success,
    ).toBe(false);
  });
});
