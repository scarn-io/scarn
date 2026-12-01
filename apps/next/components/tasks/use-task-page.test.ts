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
const stepHref = `/alice/demo/runs/${pipelineRunId}?step=implement`;

function buildConversation(
  overrides: Partial<ConversationContract> = {},
): ConversationContract {
  return {
    id: conversationId,
    projectId,
    workItemId: null,
    status: "waiting_for_person",
    messages: [],
    visit: null,
    endsWith: null,
    createdAt: "2026-10-01T12:00:00.000Z",
    closedAt: null,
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
  test("a pipeline step's Task links to its step, even with a conversation", () => {
    const task = buildTask({
      pipelineRunId,
      nodeId: "implement",
      conversationId,
    });
    expect(replyTargetFor(task, buildConversation(), stepHref)).toEqual({
      kind: "step",
      href: stepHref,
    });
  });

  test("a chat takes replies while it waits", () => {
    const task = buildTask({ workItem: null, conversationId });
    const conversation = buildConversation({
      state: "waiting",
      capabilities: chatCapabilities,
    });
    expect(replyTargetFor(task, conversation, null)).toEqual({
      kind: "chat",
      blockedReason: null,
    });
  });

  test("a chat's reply box is closed by its state and capabilities", () => {
    const task = buildTask({ workItem: null, conversationId });
    expect(
      replyTargetFor(
        task,
        buildConversation({ state: "running", capabilities: chatCapabilities }),
        null,
      ),
    ).toEqual({ kind: "chat", blockedReason: "The agent is working…" });
    expect(
      replyTargetFor(
        task,
        buildConversation({
          state: "waiting",
          capabilities: { ...chatCapabilities, canReply: false },
        }),
        null,
      ),
    ).toEqual({
      kind: "chat",
      blockedReason: "Only project members can reply",
    });
  });

  test("a work-item Task's conversation accepts replies by its raw status", () => {
    const task = buildTask({ conversationId });
    expect(
      replyTargetFor(
        task,
        buildConversation({ status: "waiting_for_person" }),
        null,
      ),
    ).toEqual({ kind: "conversation", acceptsReplies: true });
    expect(
      replyTargetFor(
        task,
        buildConversation({ status: "reply_pending" }),
        null,
      ),
    ).toEqual({ kind: "conversation", acceptsReplies: true });
    expect(
      replyTargetFor(task, buildConversation({ status: "agent_turn" }), null),
    ).toEqual({ kind: "conversation", acceptsReplies: false });
    expect(
      replyTargetFor(task, buildConversation({ status: "closed" }), null),
    ).toEqual({ kind: "conversation", acceptsReplies: false });
  });

  test("a Task without a conversation has no reply area", () => {
    expect(replyTargetFor(buildTask(), null, null)).toEqual({ kind: "none" });
  });

  test("a conversation not read yet has no reply area", () => {
    expect(replyTargetFor(buildTask({ conversationId }), null, null)).toEqual({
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
