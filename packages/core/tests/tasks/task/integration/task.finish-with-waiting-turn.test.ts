import { describe, expect } from "bun:test";
import { asc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { taskRuns } from "@/lib/db/schema";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { concurrentTest, unwrapAsync } from "tests/utils";
import { createHandOverHarness } from "./hand-over-test-support";

/**
 * Rule 5 (decision 15.5 of `docs/plans/conversations-never-end.md`): a
 * `turns` Task whose agent finishes while a person's message waits for its
 * next turn takes that turn instead of ending, and its findings are thrown
 * away.
 */
describe("finishing with a turn waiting", () => {
  const {
    requireSetup,
    seedItem,
    startTask,
    claim,
    completeRun,
    loadTask,
    messagesOf,
    handedOver,
    conversationRoutes,
  } = createHandOverHarness();

  const runsOf = async (taskId: UuidV7) =>
    await getDb()
      .select()
      .from(taskRuns)
      .where(eq(taskRuns.taskId, taskId))
      .orderBy(asc(taskRuns.turn), asc(taskRuns.attempt));

  const send = async (conversationId: UuidV7, body: string) =>
    await unwrapAsync(
      conversationRoutes(conversationId).messages.post(
        { body },
        { headers: requireSetup().headers },
      ),
    );

  /** Turn 2, claimed, of a paused Task, and a person's message sent while it runs. */
  const runningWithMessage = async (kind: "conversation" | "findings") => {
    const { workItemId, taskId, conversationId } = await handedOver(kind);
    await send(conversationId, "v2, please.");
    const turn2 = (await runsOf(taskId)).at(-1);
    if (!turn2) {
      throw new Error("Expected turn 2");
    }
    const claimToken = await claim(workItemId, turn2.id);
    await send(conversationId, "Also check v1.");
    return { taskId, taskRunId: turn2.id, claimToken, conversationId };
  };

  concurrentTest(
    "the finish marker takes the next turn instead, posting the summary",
    async () => {
      const { taskId, taskRunId, claimToken, conversationId } =
        await runningWithMessage("conversation");

      await completeRun(taskRunId, claimToken, {
        status: "succeeded",
        resultJson: { summary: "Shipped v2." },
      });

      expect(await loadTask(taskId)).toMatchObject({
        status: "queued",
        resultJson: null,
      });
      expect(
        (await runsOf(taskId)).map(({ turn, attempt, status, resultJson }) => ({
          turn,
          attempt,
          status,
          resultJson,
        })),
      ).toEqual([
        { turn: 1, attempt: 1, status: "yielded", resultJson: null },
        { turn: 2, attempt: 1, status: "yielded", resultJson: null },
        { turn: 3, attempt: 1, status: "queued", resultJson: null },
      ]);
      expect(
        (await messagesOf(conversationId)).map((each) => [
          each.authorKind,
          each.body,
        ]),
      ).toEqual([
        ["agent", "v1 or v2?"],
        ["person", "v2, please."],
        ["person", "Also check v1."],
        ["agent", "Shipped v2."],
      ]);
    },
  );

  concurrentTest(
    "findings are discarded and the next turn is taken",
    async () => {
      const { taskId, taskRunId, claimToken, conversationId } =
        await runningWithMessage("findings");

      await completeRun(taskRunId, claimToken, {
        status: "succeeded",
        resultJson: { fix: "v2" },
      });

      expect(await loadTask(taskId)).toMatchObject({
        status: "queued",
        resultJson: null,
      });
      expect(
        (await runsOf(taskId)).map(({ status, resultJson }) => [
          status,
          resultJson,
        ]),
      ).toEqual([
        ["yielded", null],
        ["yielded", null],
        ["queued", null],
      ]);
      expect(
        (await messagesOf(conversationId)).map((each) => each.authorKind),
      ).toEqual(["agent", "person", "person"]);
    },
  );

  concurrentTest("a finish with no message waiting ends the Task", async () => {
    const workItemId = await seedItem();
    const { taskId, taskRunId } = await startTask(workItemId, "findings");

    await completeRun(taskRunId, await claim(workItemId, taskRunId), {
      status: "succeeded",
      resultJson: { fix: "v2" },
    });

    expect(await loadTask(taskId)).toMatchObject({
      status: "succeeded",
      resultJson: { fix: "v2" },
    });
    expect(await runsOf(taskId)).toHaveLength(1);
  });
});
