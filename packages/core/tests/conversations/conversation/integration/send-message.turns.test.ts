/**
 * `sendMessage` rules 1, 2 and 4 and the 409 (decisions 15 and 18 of
 * `docs/plans/conversations-never-end.md`): which turn a message joins, one
 * turn at a time per conversation, and a full group refusing a follow-up.
 */
import { describe, expect } from "bun:test";
import { desc, eq } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { conversationMessages, taskRuns, tasks } from "@/lib/db/schema";
import { serialTest, unwrapAsync } from "tests/utils";
import { createConcurrencyGroupHarness } from "tests/tasks/task/integration/concurrency-group-test-support";
import { tasksOfConversation } from "../conversation-tasks-test-support";
import {
  createRepoConversationHarness,
  FAILURE,
} from "../repo-conversation-test-support";

const statusesOf = async (conversationId: UuidV7) =>
  (await tasksOfConversation(conversationId)).map((task) => task.status);

const bodiesOf = async (conversationId: UuidV7) =>
  (
    await getDb()
      .select()
      .from(conversationMessages)
      .where(eq(conversationMessages.conversationId, conversationId))
  ).map((message) => message.body);

describe("sending a message in a chat", () => {
  const { h, create, claim, answer, reply, runsOf, retryChat } =
    createRepoConversationHarness();

  /** Claims the run and fetches its context, so its attempt is under way. */
  const startAttempt = async (taskRunId: string) => {
    const claimToken = await claim(taskRunId);
    const context = await h.workerContext(taskRunId, claimToken);
    return { claimToken, context };
  };

  const yieldAs = async (taskRunId: string, claimToken: string) =>
    await unwrapAsync(
      h.apiClient.api["task-runs"]({ taskRunId }).yields.post(
        { claimToken, message: "Done." },
        { headers: h.requireSetup().headers },
      ),
    );

  serialTest(
    "during a default-mode attempt, messages wait in one follow-up that starts when the Task ends",
    async () => {
      const chat = await create();
      const conversationId = parseUuidV7(chat.conversationId);
      const { claimToken } = await startAttempt(chat.taskRunId);

      expect((await reply(conversationId, "Also the tests?")).status).toBe(200);
      expect((await reply(conversationId, "And the docs?")).status).toBe(200);
      expect(await statusesOf(conversationId)).toEqual([
        "running",
        "waiting_for_turn",
      ]);
      const followUp = (await tasksOfConversation(conversationId))[1];
      expect(await runsOf(followUp?.id ?? "")).toEqual([]);

      await yieldAs(chat.taskRunId, claimToken);

      expect(await statusesOf(conversationId)).toEqual(["succeeded", "queued"]);
      const [run] = await runsOf(followUp?.id ?? "");
      if (!run) {
        throw new Error("Expected the follow-up's first run");
      }
      const { context } = await startAttempt(run.id);
      const prompt = JSON.stringify(context);
      expect(prompt).toContain("Also the tests?");
      expect(prompt).toContain("And the docs?");
    },
  );

  serialTest(
    "during a turns Task's attempt, a message is its next turn, queued when the attempt ends",
    async () => {
      const chat = await create(undefined, undefined, undefined, 5);
      const conversationId = parseUuidV7(chat.conversationId);
      const { claimToken } = await startAttempt(chat.taskRunId);

      expect((await reply(conversationId, "Which file?")).status).toBe(200);
      expect(await statusesOf(conversationId)).toEqual(["running"]);

      await yieldAs(chat.taskRunId, claimToken);

      expect(await statusesOf(conversationId)).toEqual(["queued"]);
      const runs = await runsOf(chat.taskId);
      expect(runs.map(({ turn, status }) => ({ turn, status }))).toEqual([
        { turn: 1, status: "yielded" },
        { turn: 2, status: "queued" },
      ]);
      const { context } = await startAttempt(runs[1]?.id ?? "");
      expect(JSON.stringify(context)).toContain("Which file?");
    },
  );

  serialTest(
    "a turns Task on its last turn: a message starts a follow-up that waits for it",
    async () => {
      const chat = await create(undefined, undefined, undefined, 1);
      const conversationId = parseUuidV7(chat.conversationId);
      await answer(chat.taskRunId, "The cart service.");
      await reply(conversationId, "Which file?");
      await startAttempt((await runsOf(chat.taskId))[1]?.id ?? "");

      expect((await reply(conversationId, "And the tests?")).status).toBe(200);

      expect(await statusesOf(conversationId)).toEqual([
        "running",
        "waiting_for_turn",
      ]);
    },
  );

  serialTest(
    "a turns Task's retry leaves out messages sent after its turn started",
    async () => {
      const chat = await create(undefined, undefined, undefined, 5);
      const conversationId = parseUuidV7(chat.conversationId);
      await answer(chat.taskRunId, "The cart service.");
      await reply(conversationId, "Which file?");
      const turnTwo = (await runsOf(chat.taskId))[1]?.id ?? "";
      const { claimToken } = await startAttempt(turnTwo);
      await reply(conversationId, "Never mind, the tests.");
      await h.completeRun(turnTwo, claimToken, {
        status: "failed",
        errorJson: FAILURE,
      });

      const retried = await retryChat(conversationId, turnTwo);
      expect(retried.error).toBeNull();
      const retry = (await runsOf(chat.taskId)).at(-1);
      expect(retry).toMatchObject({ turn: 2, attempt: 2 });

      const { context } = await startAttempt(retry?.id ?? "");
      const prompt = JSON.stringify(context);
      expect(prompt).toContain("Which file?");
      expect(prompt).not.toContain("Never mind, the tests.");
    },
  );

  serialTest("two messages at once create at most one follow-up", async () => {
    const chat = await create();
    const conversationId = parseUuidV7(chat.conversationId);
    await answer(chat.taskRunId, "The cart service.");

    const sent = await Promise.all([
      reply(conversationId, "First?"),
      reply(conversationId, "Second?"),
    ]);

    expect(sent.map((each) => each.status)).toEqual([200, 200]);
    expect(await statusesOf(conversationId)).toEqual(["succeeded", "queued"]);
    const bodies = await bodiesOf(conversationId);
    expect(bodies).toContain("First?");
    expect(bodies).toContain("Second?");
  });
});

describe("sending a message to a step's Task", () => {
  const {
    apiClient,
    requireSetup,
    createStep,
    seedItem,
    startTask,
    yieldRun,
    succeedRun,
  } = createConcurrencyGroupHarness("send-message-turns");

  const latestRunId = async (taskId: string) => {
    const [run] = await getDb()
      .select()
      .from(taskRuns)
      .where(eq(taskRuns.taskId, taskId))
      .orderBy(desc(taskRuns.turn), desc(taskRuns.attempt))
      .limit(1);
    if (!run) {
      throw new Error("Expected a run");
    }
    return run.id;
  };

  const send = async (conversationId: UuidV7, body: string) =>
    await apiClient.api
      .conversations({ conversationId })
      .messages.post({ body }, { headers: requireSetup().headers });

  const runIdOf = (started: { run: { id: string } | null }) => {
    if (!started.run) {
      throw new Error("Expected the Task to start with a run");
    }
    return started.run.id;
  };

  const conversationOfTask = async (taskId: string) => {
    const [task] = await getDb()
      .select()
      .from(tasks)
      .where(eq(tasks.id, taskId));
    if (!task?.conversationId) {
      throw new Error("Expected the Task's conversation");
    }
    return parseUuidV7(task.conversationId);
  };

  serialTest(
    "a full group refuses the follow-up with a 409 naming who holds it, and stores nothing",
    async () => {
      const step = await createStep({ max: 1, waiting: 1 }, { maxTurns: 3 });
      const workItemId = await seedItem();
      const ended = await startTask(workItemId, step);
      await yieldRun(workItemId, runIdOf(ended), "Here's the plan.");
      const conversationId = await conversationOfTask(ended.task.id);
      expect((await send(conversationId, "Looks good.")).error).toBeNull();
      await succeedRun(workItemId, await latestRunId(ended.task.id));
      const running = await startTask(workItemId, step);
      const waiting = await startTask(workItemId, step);
      const before = await bodiesOf(conversationId);

      const refused = await send(conversationId, "Change step 2.");

      expect(refused.status).toBe(409);
      const value = refused.error?.value as unknown as {
        code: string;
        detail: string;
        meta: { holders: { taskId: string; state: string; href: string }[] };
      };
      expect(value.code).toBe("Scarn.ConcurrencyGroupFull");
      expect(
        value.meta.holders.map(({ taskId, state, href }) => ({
          taskId,
          state,
          href,
        })),
      ).toEqual([
        {
          taskId: running.task.id,
          state: "running",
          href: `runs/tasks/${running.task.id}`,
        },
        {
          taskId: waiting.task.id,
          state: "waiting",
          href: `runs/tasks/${waiting.task.id}`,
        },
      ]);
      expect(value.detail).toContain("Try again when one of them ends.");
      expect(await bodiesOf(conversationId)).toEqual(before);
      expect(await statusesOf(conversationId)).toEqual(["succeeded"]);
    },
  );
});
