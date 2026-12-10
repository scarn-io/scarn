import { describe, expect } from "bun:test";
import { eq, inArray } from "drizzle-orm";
import { createUuidV7, parseUuidV7 } from "@/common/contracts/uuid-v7";
import { BUILT_IN_CHAT_CONFIG } from "@/conversations/chat-config/domain/chat-config";
import { getDb } from "@/lib/db";
import { conversationMessages, taskRuns, tasks } from "@/lib/db/schema";
import { serialTest } from "tests/utils";
import {
  createRepoConversationHarness,
  unwrap,
} from "../repo-conversation-test-support";

describe("a conversation holding several Tasks", () => {
  const { h, created, answer, end, remove, conversationOf } =
    createRepoConversationHarness();

  /** A chat whose first Task ended, and a second ended chat Task (its follow-up) in it. */
  const withTwoEndedTasks = async () => {
    const chat = await created("How does checkout work?");
    const conversationId = parseUuidV7(chat.conversationId);
    await answer(chat.taskRunId, "Through the cart service.");
    await unwrap(end(conversationId));

    const secondTaskId = createUuidV7();
    const later = new Date(Date.now() + 60_000);
    await getDb().insert(tasks).values({
      id: secondTaskId,
      projectId: h.requireSetup().projectId,
      kind: "agent",
      prompt: "And the payment step?",
      status: "succeeded",
      schemaVersion: 1,
      conversationId,
      chatConfigJson: BUILT_IN_CHAT_CONFIG,
      createdAt: later,
      updatedAt: later,
    });
    await getDb()
      .insert(conversationMessages)
      .values(
        [
          ["person", "And the payment step?"],
          ["agent", "It calls the payments API."],
        ].map(([authorKind, body], index) => ({
          id: createUuidV7(),
          conversationId,
          authorKind: authorKind as "person" | "agent",
          authorUserId:
            authorKind === "person" ? h.requireSetup().ownerId : null,
          body: body ?? "",
          createdAt: new Date(later.getTime() + index * 1000),
        })),
      );
    return {
      conversationId,
      taskIds: [parseUuidV7(chat.taskId), secondTaskId],
    };
  };

  serialTest("lists every Task's messages in order", async () => {
    const { conversationId } = await withTwoEndedTasks();

    const conversation = await conversationOf(conversationId);

    expect(
      conversation.messages
        .filter((each) => each.authorKind !== "system")
        .map((each) => [each.authorKind, each.body]),
    ).toEqual([
      ["person", "How does checkout work?"],
      ["agent", "Through the cart service."],
      ["person", "And the payment step?"],
      ["agent", "It calls the payments API."],
    ]);
    expect(conversation).toMatchObject({
      status: "idle",
      latestTaskStatus: "succeeded",
    });
  });

  serialTest("deleting it removes both Tasks and their runs", async () => {
    const { conversationId, taskIds } = await withTwoEndedTasks();

    await unwrap(remove(conversationId));

    expect(
      await getDb().select().from(tasks).where(inArray(tasks.id, taskIds)),
    ).toEqual([]);
    expect(
      await getDb()
        .select()
        .from(taskRuns)
        .where(eq(taskRuns.taskId, taskIds[0] ?? createUuidV7())),
    ).toEqual([]);
  });
});
