import { describe, expect } from "bun:test";
import { readStoredStandaloneConversationTurnInput } from "@/conversations/conversation/contracts/standalone-conversation-turn-stored";
import { concurrentTest } from "tests/utils";
import input from "../fixtures/standalone-turns/input.json";

describe("standalone conversation turn stored input", () => {
  concurrentTest("reads the golden fixture without changing caller keys", () => {
    expect(readStoredStandaloneConversationTurnInput(input)).toEqual({
      success: true,
      value: input,
    });
  });

  for (const value of [null, "text", 12, true, [], { future: { key: 1 } }]) {
    concurrentTest(`accepts opaque JSON ${JSON.stringify(value)}`, () => {
      expect(readStoredStandaloneConversationTurnInput(value)).toEqual({
        success: true,
        value,
      });
    });
  }

  concurrentTest("rejects non-JSON data", () => {
    expect(readStoredStandaloneConversationTurnInput(undefined).success).toBe(false);
    expect(readStoredStandaloneConversationTurnInput({ invalid: undefined }).success)
      .toBe(false);
  });
});
