import { describe, expect } from "bun:test";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { taskRuns, workItemComments } from "@/lib/db/schema";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { concurrentTest, unwrapAsync } from "tests/utils";
import {
  createHandOverHarness,
  TURNS_STEP_MAX_TURNS,
} from "./hand-over-test-support";

/**
 * Pausing is opt-in. A Task in default mode (`maxTurns` null: a step without
 * turns, or a prompt Task) ends `succeeded` with `{ summary }` when its agent
 * hands over. A `turns` Task pauses, a reply is its next turn and uses no
 * extra turns, and a hand-over past its max fails it.
 */
describe("Task turns", () => {
  const {
    apiClient,
    requireSetup,
    seedItem,
    claim,
    yieldRun,
    startTask,
    loadTask,
    handedOver,
    conversationRoutes,
  } = createHandOverHarness();

  const reply = async (conversationId: UuidV7, body: string) =>
    await unwrapAsync(
      conversationRoutes(conversationId).messages.post(
        { body },
        { headers: requireSetup().headers },
      ),
    );

  const runOfTurn = async (taskId: UuidV7, turn: number) => {
    const [run] = await getDb()
      .select()
      .from(taskRuns)
      .where(and(eq(taskRuns.taskId, taskId), eq(taskRuns.turn, turn)));
    if (!run) {
      throw new Error(`Expected a run of turn ${String(turn)}`);
    }
    return run;
  };

  const commentsOn = async (workItemId: UuidV7) =>
    await getDb()
      .select()
      .from(workItemComments)
      .where(eq(workItemComments.workItemId, workItemId));

  concurrentTest(
    "a default-mode hand-over succeeds the Task with { summary } and posts no comment",
    async () => {
      const workItemId = await seedItem();
      const { taskId, taskRunId } = await startTask(workItemId, "defaultMode");
      expect((await loadTask(taskId))?.maxTurns).toBeNull();

      const run = await yieldRun(workItemId, taskRunId, {
        message: "  Checkout goes through the cart service.\n",
      });

      expect(run.status).toBe("succeeded");
      const task = await loadTask(taskId);
      expect(task).toMatchObject({ status: "succeeded", errorJson: null });
      expect(task?.resultJson).toMatchObject({
        summary: "Checkout goes through the cart service.",
      });
      expect(await commentsOn(workItemId)).toEqual([]);
    },
  );

  concurrentTest("a turns Task pauses on hand-over", async () => {
    const { taskId } = await handedOver("conversation");

    expect(await loadTask(taskId)).toMatchObject({
      status: "waiting_for_person",
      maxTurns: TURNS_STEP_MAX_TURNS,
    });
  });

  concurrentTest(
    "a reply is the next turn and grants no turn; a hand-over on the last turn fails the Task",
    async () => {
      const { workItemId, taskId, conversationId } =
        await handedOver("oneTurn");
      expect((await loadTask(taskId))?.maxTurns).toBe(1);

      await reply(conversationId, "Keep going.");

      expect((await loadTask(taskId))?.maxTurns).toBe(1);
      const continuation = await runOfTurn(taskId, 2);
      await yieldRun(workItemId, continuation.id, {
        message: "Anything else?",
      });

      const task = await loadTask(taskId);
      expect(task?.status).toBe("failed");
      expect(task?.errorJson).toMatchObject({ name: "Scarn.MaxTurnsExceeded" });
    },
  );

  concurrentTest(
    "a turns Task ends on findings after talking to a person",
    async () => {
      const { workItemId, taskId, conversationId } = await handedOver();
      await reply(conversationId, "v2.");
      const continuation = await runOfTurn(taskId, 2);
      const claimToken = await claim(workItemId, continuation.id);

      await unwrapAsync(
        apiClient.api["task-runs"]({
          taskRunId: continuation.id,
        }).completions.post(
          {
            claimToken,
            status: "succeeded",
            resultJson: { target: "v2" },
            errorJson: null,
          },
          { headers: requireSetup().headers },
        ),
      );

      expect(await loadTask(taskId)).toMatchObject({
        status: "succeeded",
        resultJson: { target: "v2" },
      });
      expect(await commentsOn(workItemId)).toEqual([]);
    },
  );

  concurrentTest("a prompt Task is in default mode", async () => {
    const { projectId, headers } = requireSetup();
    const workItemId = await seedItem();
    const created = await unwrapAsync(
      apiClient.api.tasks.post(
        {
          projectId,
          workItemId,
          prompt: "Talk it through.",
          inputJson: null,
        },
        { headers },
      ),
    );
    expect(created.task.maxTurns).toBeNull();
    expect((await loadTask(created.task.id))?.grantRequests).toBe(false);
    if (!created.run) {
      throw new Error("Expected the prompt Task's run");
    }

    await yieldRun(workItemId, created.run.id, { message: "Done looking." });

    expect((await loadTask(created.task.id))?.status).toBe("succeeded");
  });
});
