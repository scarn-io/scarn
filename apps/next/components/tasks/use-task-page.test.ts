import { describe, expect, test } from "bun:test";
import {
  parseUuidV7,
  type ConversationContract,
} from "@scarn/api/frontend-contracts";
import { buildTask, projectId } from "./tasks-test-support";

const { replyTargetFor, taskStartedByText } = await import("./use-task-page");

const conversationId = parseUuidV7("019e9a92-b432-73e8-9341-3519156fa920");
const pipelineRunId = parseUuidV7("019e9a92-b432-73e8-9341-3519156fa930");
const viewerId = parseUuidV7("019e9a92-b432-73e8-9341-3519156fa700");

function buildConversation(
  overrides: Partial<ConversationContract> = {},
): ConversationContract {
  return {
    id: conversationId,
    projectId,
    workItemId: null,
    status: "idle",
    latestTaskStatus: "waiting_for_person",
    messages: [],
    visit: null,
    endsWith: null,
    createdAt: "2026-10-01T12:00:00.000Z",
    ...overrides,
  };
}

const chatCapabilities = {
  canReply: true,
  canRetry: true,
  canEnd: true,
  canDelete: true,
};

describe("replyTargetFor", () => {
  test("a pipeline step's Task with a conversation gets the composer", () => {
    const task = buildTask({
      pipelineRunId,
      nodeId: "implement",
      conversationId,
    });
    expect(replyTargetFor(task, buildConversation())).toEqual({
      kind: "conversation",
    });
  });

  test("a chat gets the chat composer, whatever its state", () => {
    const task = buildTask({ workItem: null, conversationId });
    for (const state of ["waiting", "running", "ended"] as const) {
      expect(
        replyTargetFor(
          task,
          buildConversation({ state, capabilities: chatCapabilities }),
        ),
      ).toEqual({ kind: "chat" });
    }
  });

  test("a conversation gets the composer while its Task works or ended", () => {
    const task = buildTask({ conversationId });
    for (const latestTaskStatus of ["running", "succeeded"] as const) {
      expect(
        replyTargetFor(task, buildConversation({ latestTaskStatus })),
      ).toEqual({ kind: "conversation" });
    }
  });

  test("a Task without a conversation has no composer", () => {
    expect(replyTargetFor(buildTask(), null)).toEqual({ kind: "none" });
  });

  test("a conversation not read yet has no composer", () => {
    expect(replyTargetFor(buildTask({ conversationId }), null)).toEqual({
      kind: "none",
    });
  });
});

describe("taskStartedByText", () => {
  test("the viewer's own Task reads you", () => {
    expect(taskStartedByText(buildTask(), viewerId)).toBe("you");
  });

  test("another person's Task reads their name", () => {
    expect(taskStartedByText(buildTask(), null)).toBe("alice");
  });

  test("an automation's Task reads its title", () => {
    const task = buildTask({
      startedBy: {
        kind: "automation",
        automationId: parseUuidV7("019e9a92-b432-73e8-9341-3519156fa940"),
        key: "triage",
        title: "Triage",
      },
    });
    expect(taskStartedByText(task, viewerId)).toBe("Triage");
  });

  test("a pipeline step's Task without a starter reads Pipeline", () => {
    const task = buildTask({ pipelineRunId, startedBy: { kind: "system" } });
    expect(taskStartedByText(task, viewerId)).toBe("Pipeline");
  });
});
