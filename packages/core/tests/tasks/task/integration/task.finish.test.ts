import { describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { taskRuns } from "@/lib/db/schema";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { ConversationMessageEntity } from "@/conversations/conversation/domain/conversation-message-entity";
import { concurrentTest, unwrapAsync } from "tests/utils";
import { createHandOverHarness } from "./hand-over-test-support";

/**
 * Finish (`POST /tasks/:taskId/finish`, decision 23): a paused `turns` Task
 * with no result schema succeeds with `{ conversationId, summary }`.
 * Refused (422 `TASK_NOT_FINISHABLE`) on a default-mode Task, one with a
 * result schema, or while a turn waits.
 */
describe("finishing a Task", () => {
  const {
    appContext,
    requireSetup,
    loadTask,
    messagesOf,
    handedOver,
    taskRoutes,
    conversationRoutes,
  } = createHandOverHarness();

  const finish = (taskId: UuidV7) =>
    taskRoutes(taskId).finish.post(undefined, {
      headers: requireSetup().headers,
    });

  const runCountOf = async (taskId: UuidV7) =>
    (await getDb().select().from(taskRuns).where(eq(taskRuns.taskId, taskId)))
      .length;

  concurrentTest(
    "succeeds a paused Task with no result schema with the agent's last message as its summary",
    async () => {
      const { taskId, conversationId } = await handedOver(
        "conversation",
        "Plan: ship v2 behind a flag.",
      );

      const finished = await unwrapAsync(finish(taskId));

      expect(finished.id).toBe(conversationId);
      expect(finished.messages.at(-1)).toMatchObject({
        authorKind: "system",
        body: expect.stringMatching(/^.+ finished the Task$/) as string,
      });
      expect(await loadTask(taskId)).toMatchObject({
        status: "succeeded",
        resultJson: { conversationId, summary: "Plan: ship v2 behind a flag." },
      });
      expect(await runCountOf(taskId)).toBe(1);
    },
  );

  concurrentTest("is refused on a Task with a result schema", async () => {
    const { taskId, conversationId } = await handedOver("findings");

    const refused = await finish(taskId);

    expect(refused.status).toBe(422);
    expect(refused.error?.value).toMatchObject({
      code: "TASK_NOT_FINISHABLE",
      meta: { reason: "result_schema" },
    });
    expect((await loadTask(taskId))?.status).toBe("waiting_for_person");
    expect(
      (await messagesOf(conversationId)).map((each) => each.authorKind),
    ).toEqual(["agent"]);
  });

  concurrentTest("is refused on a default-mode Task", async () => {
    const { taskId } = await handedOver("defaultMode");
    const before = await loadTask(taskId);

    const refused = await finish(taskId);

    expect(refused.status).toBe(422);
    expect(refused.error?.value).toMatchObject({
      code: "TASK_NOT_FINISHABLE",
      meta: { reason: "default_mode" },
    });
    expect(await loadTask(taskId)).toEqual(before);
  });

  concurrentTest("is refused while a person's message waits", async () => {
    const { taskId, conversationId } = await handedOver("conversation");
    await appContext.conversationRepo.insertMessage(
      ConversationMessageEntity.person({
        conversationId,
        authorUserId: requireSetup().ownerId,
        body: "One more thing.",
      }),
    );

    const refused = await finish(taskId);

    expect(refused.status).toBe(422);
    expect(refused.error?.value).toMatchObject({
      code: "TASK_NOT_FINISHABLE",
      meta: { reason: "turn_waiting" },
    });
    expect((await loadTask(taskId))?.status).toBe("waiting_for_person");
  });

  concurrentTest("is refused while the Task isn't paused", async () => {
    const { taskId, conversationId } = await handedOver("conversation");
    await unwrapAsync(
      conversationRoutes(conversationId).messages.post(
        { body: "v2, please." },
        { headers: requireSetup().headers },
      ),
    );

    const refused = await finish(taskId);

    expect(refused.status).toBe(422);
    expect(refused.error?.value).toMatchObject({
      code: "TASK_NOT_FINISHABLE",
      meta: { reason: "not_paused" },
    });
    expect((await loadTask(taskId))?.status).toBe("queued");
    expect(await runCountOf(taskId)).toBe(2);
  });
});
