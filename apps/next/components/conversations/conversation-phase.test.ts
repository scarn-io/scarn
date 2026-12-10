import { describe, expect, test } from "bun:test";
import { conversationPhase } from "./conversation-phase";

describe("conversationPhase", () => {
  test.each([
    ["idle", "waiting_for_person", "waiting"],
    ["queued", "waiting_for_person", "reply_queued"],
    ["queued", "queued", "reply_queued"],
    ["working", "running", "thinking"],
    ["idle", "succeeded", "ended"],
    ["queued", "failed", "ended"],
    ["idle", "cancelled", "ended"],
    ["idle", null, "ended"],
  ] as const)("%s with its latest Task %s is %s", (status, task, phase) => {
    expect(conversationPhase({ status, latestTaskStatus: task })).toBe(phase);
  });
});
