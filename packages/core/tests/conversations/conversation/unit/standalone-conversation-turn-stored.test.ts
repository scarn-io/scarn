import { describe, expect, test } from "bun:test";
import { readStoredStandaloneConversationTurnInput } from "@/conversations/conversation/contracts/standalone-conversation-turn-stored";
import input from "../fixtures/standalone-turns/input.json";

describe("standalone conversation turn stored input", () => {
  test("reads the golden fixture without changing caller keys", () => {
    expect(readStoredStandaloneConversationTurnInput(input)).toEqual({
      success: true,
      value: input,
    });
  });

  for (const value of [null, "text", 12, true, [], { future: { key: 1 } }]) {
    test(`accepts opaque JSON ${JSON.stringify(value)}`, () => {
      expect(readStoredStandaloneConversationTurnInput(value)).toEqual({
        success: true,
        value,
      });
    });
  }

  test("rejects non-JSON data", () => {
    expect(readStoredStandaloneConversationTurnInput(undefined).success).toBe(false);
    expect(readStoredStandaloneConversationTurnInput({ invalid: undefined }).success)
      .toBe(false);
  });
});
