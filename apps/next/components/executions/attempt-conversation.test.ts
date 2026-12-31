import { describe, expect, test } from "bun:test";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";
import { conversationCutOff, messagesBefore } from "./attempt-conversation";
import {
  buildRunAttempt,
  buildRunExecution,
  buildVisit,
} from "./execution-detail-view.test-helpers";

const at = (second: number) =>
  `2026-06-05T12:00:${String(second).padStart(2, "0")}.000Z`;

describe("messagesBefore", () => {
  const asked = { body: "asked", createdAt: at(10) };
  const firstSteer = { body: "first steer", createdAt: at(20) };
  const reworked = { body: "reworked", createdAt: at(25) };
  const secondSteer = { body: "second steer", createdAt: at(30) };
  const messages = [asked, firstSteer, reworked, secondSteer];

  test("keeps everything when no attempt follows", () => {
    expect(messagesBefore(messages, null)).toEqual(messages);
  });

  test("a visit steered twice shows each attempt only what was said by its end", () => {
    expect(messagesBefore(messages, at(20))).toEqual([asked]);
    expect(messagesBefore(messages, at(30))).toEqual([
      asked,
      firstSteer,
      reworked,
    ]);
  });

  test("compares instants, not their text", () => {
    expect(messagesBefore([asked], "2026-06-05T12:00:10Z")).toEqual([]);
  });
});

describe("conversationCutOff", () => {
  const id = (suffix: string) =>
    parseUuidV7(`019e9a92-b432-73e8-9341-${suffix.padStart(12, "0")}`);
  const review = (attemptNumber: number, conversationId: string | null) =>
    buildVisit({
      id: id(String(attemptNumber)),
      nodeId: "review",
      attemptNumber,
      conversationId: conversationId === null ? null : id(conversationId),
    });
  const runOf = (...conversationIds: (string | null)[]) =>
    buildRunExecution({
      id: id("e1"),
      attemptNumber: conversationIds.length,
      attempts: conversationIds.map((_, index) =>
        buildRunAttempt({ number: index + 1, startedAt: at(10 * (index + 1)) }),
      ),
      visits: conversationIds.map((conversationId, index) =>
        review(index + 1, conversationId),
      ),
    });

  test("is the start of the next attempt that continues the conversation", () => {
    const run = runOf("c1", "c1", "c1");
    expect(conversationCutOff(run, 1, review(1, "c1"))).toBe(at(20));
    expect(conversationCutOff(run, 2, review(2, "c1"))).toBe(at(30));
    expect(conversationCutOff(run, 3, review(3, "c1"))).toBeNull();
  });

  test("a plain re-run leaves the conversation whole, so a late reply still shows", () => {
    expect(
      conversationCutOff(runOf("c1", "c2"), 1, review(1, "c1")),
    ).toBeNull();
    expect(
      conversationCutOff(runOf("c1", null), 1, review(1, "c1")),
    ).toBeNull();
  });

  test("skips an attempt that didn't continue it", () => {
    expect(
      conversationCutOff(runOf("c1", "c2", "c1"), 1, review(1, "c1")),
    ).toBe(at(30));
  });

  test("a visit without a conversation has none", () => {
    expect(
      conversationCutOff(runOf(null, null), 1, review(1, null)),
    ).toBeNull();
    expect(conversationCutOff(runOf(null, null), 1, null)).toBeNull();
  });
});
