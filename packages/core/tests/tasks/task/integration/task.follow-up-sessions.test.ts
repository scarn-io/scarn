import { describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { conversationMessages, taskRuns, tasks } from "@/lib/db/schema";
import {
  createUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import { concurrentTest, unwrapAsync } from "tests/utils";
import {
  createHandOverHarness,
  trackingObjectStore,
} from "./hand-over-test-support";

/**
 * Decision 24 of `docs/plans/conversations-never-end.md`: a run that ends a
 * Task keeps the agent session the worker saved, and the Task ending keeps
 * it as its conversation's latest. A follow-up (a Task in the same
 * conversation whose `previous_task_id` is the ended Task) restores it on
 * its first run; once it's gone, the follow-up starts fresh from the
 * transcript.
 */
describe("a follow-up restores the session its previous Task saved", () => {
  const objectStore = trackingObjectStore();
  const {
    requireSetup,
    apiClient,
    seedItem,
    claim,
    startTask,
    workerContext,
    loadTask,
  } = createHandOverHarness({ objectStore: objectStore.store });

  const sessionColumnsOf = async (taskRunId: string) => {
    const [row] = await getDb()
      .select({
        key: taskRuns.sessionObjectKey,
        size: taskRuns.sessionSizeBytes,
      })
      .from(taskRuns)
      .where(eq(taskRuns.id, taskRunId));
    return row;
  };

  /** A default-mode Task whose only run ends it, saving its session. */
  const endedWithSession = async () => {
    const workItemId = await seedItem();
    const { taskId, taskRunId } = await startTask(workItemId, "defaultMode");
    const claimToken = await claim(workItemId, taskRunId);
    const routes = apiClient.api["task-runs"]({ taskRunId });
    const { headers } = requireSetup();
    const upload = await unwrapAsync(
      routes["session-upload-url"].post(
        { claimToken, sizeBytes: 256 },
        { headers },
      ),
    );
    await unwrapAsync(
      routes.completions.post(
        {
          claimToken,
          status: "succeeded",
          resultJson: { summary: "Fixed it on v1." },
          errorJson: null,
          sessionObjectKey: upload.objectKey,
          sessionSizeBytes: 256,
        },
        { headers },
      ),
    );
    const conversationId = (await loadTask(taskId))?.conversationId;
    if (!conversationId) {
      throw new Error("Expected the ended Task's conversation");
    }
    return {
      workItemId,
      taskId,
      taskRunId,
      sessionKey: upload.objectKey,
      conversationId: conversationId as UuidV7,
    };
  };

  /**
   * A follow-up of `previousTaskId`: a new Task on the same work item, put in
   * its conversation, with a person's message waiting for it.
   */
  const followUp = async (
    ended: Awaited<ReturnType<typeof endedWithSession>>,
    body: string,
  ) => {
    const { taskId, taskRunId } = await startTask(
      ended.workItemId,
      "defaultMode",
    );
    await getDb()
      .update(tasks)
      .set({
        conversationId: ended.conversationId,
        previousTaskId: ended.taskId,
      })
      .where(eq(tasks.id, taskId));
    await getDb().insert(conversationMessages).values({
      id: createUuidV7(),
      conversationId: ended.conversationId,
      authorKind: "person",
      authorUserId: requireSetup().ownerId,
      body,
    });
    const claimToken = await claim(ended.workItemId, taskRunId);
    return {
      taskRunId,
      claimToken,
      context: await workerContext(taskRunId, claimToken),
    };
  };

  concurrentTest(
    "the session saved when the Task ended is kept and restored by its follow-up",
    async () => {
      const ended = await endedWithSession();
      expect(await sessionColumnsOf(ended.taskRunId)).toEqual({
        key: ended.sessionKey,
        size: 256,
      });
      expect((await loadTask(ended.taskId))?.status).toBe("succeeded");
      expect(objectStore.deletedKeys).not.toContain(ended.sessionKey);

      const { context } = await followUp(ended, "Now do v2 as well.");

      expect(context.task.savesSession).toBe(true);
      expect(context.restoreSession?.downloadUrl).toBe(
        `https://store.test/get/${ended.sessionKey}`,
      );
      expect(context.restoreSession?.message).toContain("Now do v2 as well.");
    },
  );

  concurrentTest(
    "once the session has expired, the follow-up starts fresh with the transcript",
    async () => {
      const ended = await endedWithSession();
      await getDb()
        .update(taskRuns)
        .set({ sessionObjectKey: null, sessionSizeBytes: null })
        .where(eq(taskRuns.id, ended.taskRunId));

      const { context } = await followUp(ended, "Now do v2 as well.");

      expect(context.restoreSession).toBeNull();
      expect(context.agentPrompt.promptText).toContain("Fixed it on v1.");
      expect(context.agentPrompt.promptText).toContain("Now do v2 as well.");
    },
  );

  concurrentTest(
    "the follow-up saving its own session releases the one it restored",
    async () => {
      const ended = await endedWithSession();
      const next = await followUp(ended, "Now do v2 as well.");
      const routes = apiClient.api["task-runs"]({ taskRunId: next.taskRunId });
      const { headers } = requireSetup();
      const upload = await unwrapAsync(
        routes["session-upload-url"].post(
          { claimToken: next.claimToken, sizeBytes: 64 },
          { headers },
        ),
      );
      await unwrapAsync(
        routes.completions.post(
          {
            claimToken: next.claimToken,
            status: "succeeded",
            resultJson: { summary: "Done on v2." },
            errorJson: null,
            sessionObjectKey: upload.objectKey,
            sessionSizeBytes: 64,
          },
          { headers },
        ),
      );

      expect(await sessionColumnsOf(ended.taskRunId)).toEqual({
        key: null,
        size: null,
      });
      expect(objectStore.deletedKeys).toContain(ended.sessionKey);
      expect(await sessionColumnsOf(next.taskRunId)).toEqual({
        key: upload.objectKey,
        size: 64,
      });
      expect(objectStore.deletedKeys).not.toContain(upload.objectKey);
    },
  );
});
