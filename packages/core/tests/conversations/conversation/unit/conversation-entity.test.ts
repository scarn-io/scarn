import { describe, expect } from "bun:test";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import { ConversationEntity } from "@/conversations/conversation/domain/conversation-entity";
import { type ConversationStatus } from "@/conversations/conversation/contracts/conversation-status";
import { ConversationMessageEntity } from "@/conversations/conversation/domain/conversation-message-entity";
import { CONVERSATION_MESSAGE_BODY_MAX_LENGTH } from "@/conversations/conversation/contracts/conversation-message-terms";
import { CoreValidationError } from "@/lib/errors";
import { concurrentTest } from "tests/utils";

const earlier = new Date("2026-06-01T09:00:00.000Z");
const now = new Date("2026-06-01T09:05:00.000Z");

const conversationIn = (status: ConversationStatus) =>
  ConversationEntity.rehydrate({
    id: createUuidV7(),
    projectId: createUuidV7(),
    workItemId: createUuidV7(),
    status,
    createdAt: earlier,
    updatedAt: earlier,
  });

const expectValidationCode = (fn: () => unknown, code: string) => {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(CoreValidationError);
    expect((error as CoreValidationError).code).toBe(code);
    return;
  }
  throw new Error(`Expected ${code}`);
};

describe("conversation entity", () => {
  concurrentTest("starts idle", () => {
    const conversation = ConversationEntity.start({
      projectId: createUuidV7(),
      workItemId: null,
      now,
    });
    expect(conversation).toMatchObject({
      status: "idle",
      workItemId: null,
      createdAt: now,
    });
  });

  concurrentTest.each(["idle", "queued", "working"] as const)(
    "a person message in %s queues the next turn",
    (status) => {
      expect(conversationIn(status).acceptPersonMessage(now)).toMatchObject({
        status: "queued",
        updatedAt: now,
      });
    },
  );

  concurrentTest("delivery gives the agent the floor", () => {
    expect(conversationIn("queued").deliver(now).status).toBe("working");
  });

  concurrentTest("the agent ending its turn leaves it idle", () => {
    expect(conversationIn("working").awaitPerson(now)).toMatchObject({
      status: "idle",
      updatedAt: now,
    });
  });

  concurrentTest.each([
    ["working", "idle"],
    ["idle", "idle"],
    ["queued", "queued"],
  ] as const)("its Task ending settles %s to %s", (status, settled) => {
    expect(conversationIn(status).settle(now).status).toBe(settled);
  });

  concurrentTest("retry gives the agent the floor", () => {
    expect(conversationIn("idle").reopenForRetry(now)).toMatchObject({
      status: "working",
      updatedAt: now,
    });
  });

  concurrentTest("retry keeps a turn that was never delivered queued", () => {
    expect(conversationIn("queued").reopenForRetry(now).status).toBe("queued");
  });

  concurrentTest(
    "a repo conversation opens with its first turn queued and no work item",
    () => {
      const projectId = createUuidV7();
      expect(ConversationEntity.open({ projectId, now })).toMatchObject({
        projectId,
        workItemId: null,
        status: "queued",
        createdAt: now,
      });
    },
  );
});

describe("conversation message entity", () => {
  const conversationId = createUuidV7();

  concurrentTest("trims the body", () => {
    expect(
      ConversationMessageEntity.person({
        conversationId,
        authorUserId: createUuidV7(),
        body: "  Target v2.  ",
      }).body,
    ).toBe("Target v2.");
  });

  concurrentTest("requires a body", () => {
    expectValidationCode(
      () =>
        ConversationMessageEntity.agent({
          conversationId,
          taskRunId: createUuidV7(),
          body: "   ",
        }),
      "CONVERSATION_MESSAGE_BODY_REQUIRED",
    );
  });

  concurrentTest("caps the body length", () => {
    expectValidationCode(
      () =>
        ConversationMessageEntity.person({
          conversationId,
          authorUserId: createUuidV7(),
          body: "x".repeat(CONVERSATION_MESSAGE_BODY_MAX_LENGTH + 1),
        }),
      "CONVERSATION_MESSAGE_BODY_TOO_LONG",
    );
  });

  concurrentTest("only an agent message has no author user", () => {
    const agent = ConversationMessageEntity.agent({
      conversationId,
      taskRunId: createUuidV7(),
      body: "Which version?",
    });
    expectValidationCode(
      () =>
        ConversationMessageEntity.rehydrate({
          ...agent.toJSON(),
          authorUserId: createUuidV7(),
        }),
      "CONVERSATION_MESSAGE_AUTHOR_INVALID",
    );
    expectValidationCode(
      () =>
        ConversationMessageEntity.rehydrate({
          ...agent.toJSON(),
          authorKind: "system",
        }),
      "CONVERSATION_MESSAGE_AUTHOR_INVALID",
    );
  });
});
