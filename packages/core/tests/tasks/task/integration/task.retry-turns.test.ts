import { describe, expect } from "bun:test";
import { asc, eq } from "drizzle-orm";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { taskRuns } from "@/lib/db/schema";
import { concurrentTest, unwrapAsync } from "tests/utils";
import { createHandOverHarness } from "./hand-over-test-support";

const failure = { name: "AgentCrashed", message: "The agent crashed." };

/**
 * A retry tries the last turn again: it starts from that turn's base branch
 * and counts only that turn's attempts against the retry policy.
 */
describe("retrying a turn", () => {
  const h = createHandOverHarness();

  const runsOf = async (taskId: UuidV7) =>
    await getDb()
      .select()
      .from(taskRuns)
      .where(eq(taskRuns.taskId, taskId))
      .orderBy(asc(taskRuns.turn), asc(taskRuns.attempt));

  const latestRunOf = async (taskId: UuidV7) => {
    const run = (await runsOf(taskId)).at(-1);
    if (!run) {
      throw new Error("Expected a run");
    }
    return run;
  };

  const failLatest = async (workItemId: UuidV7, taskId: UuidV7) => {
    const run = await latestRunOf(taskId);
    await h.completeRun(run.id, await h.claim(workItemId, run.id), {
      status: "failed",
      errorJson: failure,
    });
  };

  const reply = async (conversationId: UuidV7, body: string) =>
    await unwrapAsync(
      h
        .conversationRoutes(conversationId)
        .messages.post({ body }, { headers: h.requireSetup().headers }),
    );

  concurrentTest(
    "a turn-2 retry starts from turn 2's base branch",
    async () => {
      const { workItemId, taskId, conversationId } =
        await h.handedOver("retrying");
      await reply(conversationId, "v2, please.");
      await failLatest(workItemId, taskId);

      const runs = await runsOf(taskId);
      expect(
        runs.map(({ turn, attempt, baseBranch }) => ({
          turn,
          attempt,
          baseBranch,
        })),
      ).toEqual([
        { turn: 1, attempt: 1, baseBranch: runs[0]?.baseBranch ?? null },
        { turn: 2, attempt: 1, baseBranch: "scarn/hand-over-1" },
        { turn: 2, attempt: 2, baseBranch: "scarn/hand-over-1" },
      ]);
      expect(runs[0]?.baseBranch).not.toBe("scarn/hand-over-1");
    },
  );

  concurrentTest("retries used up in turn 1 leave turn 2 its own", async () => {
    const workItemId = await h.seedItem();
    const { taskId } = await h.startTask(workItemId, "retryingTwice");
    await failLatest(workItemId, taskId);
    await failLatest(workItemId, taskId);
    const third = await latestRunOf(taskId);
    expect(third).toMatchObject({ turn: 1, attempt: 3, status: "queued" });
    await h.yieldRun(workItemId, third.id, { message: "v1 or v2?" });
    const conversationId = (await h.loadTask(taskId))?.conversationId;
    if (!conversationId) {
      throw new Error("Expected the Task's conversation");
    }
    await reply(conversationId as UuidV7, "v2, please.");
    await failLatest(workItemId, taskId);

    expect(await latestRunOf(taskId)).toMatchObject({
      turn: 2,
      attempt: 2,
      status: "queued",
    });
    expect((await h.loadTask(taskId))?.status).toBe("queued");
  });

  concurrentTest(
    "a manual retry of a run whose lease lapsed stores it as abandoned and queues the next attempt",
    async () => {
      const { headers } = h.requireSetup();
      const workItemId = await h.seedItem();
      const { taskId, taskRunId } = await h.startTask(workItemId);
      await h.claim(workItemId, taskRunId);
      await getDb()
        .update(taskRuns)
        .set({ leaseExpiresAt: new Date("2026-01-01T11:00:00.000Z") })
        .where(eq(taskRuns.id, taskRunId));

      const retried = await unwrapAsync(
        h.apiClient.api
          .tasks({ taskId })
          .retry.post({ expectedLatestRunId: taskRunId }, { headers }),
      );

      const runs = await runsOf(taskId);
      expect(runs).toMatchObject([
        {
          id: taskRunId,
          turn: 1,
          attempt: 1,
          status: "abandoned",
          errorJson: { code: "TASK_ABANDONED" },
          claimToken: null,
        },
        { id: retried.taskRunId, turn: 1, attempt: 2, status: "queued" },
      ]);
      expect(runs[0]?.completedAt).not.toBeNull();
    },
  );
});
