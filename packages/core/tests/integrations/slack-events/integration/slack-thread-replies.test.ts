/**
 * Phase 7b of `docs/plans/slack-integration.md`: the call sites that tell a
 * Slack thread its chat's answer, failure or cancel, through
 * `SlackThreadReplyPort`, each posting once in the right thread.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { SLACK_MESSAGE_TOPIC } from "@/integrations/slack-events/contracts/slack-message-payload-stored";
import { getDb } from "@/lib/db";
import {
  conversationMessages,
  outboxMessages,
  taskRuns,
  tasks,
} from "@/lib/db/schema";
import { unwrapAsync } from "tests/utils";
import type { SlackEventsHarness } from "./slack-events-test-support";
import {
  drain,
  idsIn,
  postedIn,
  startThread,
  type Thread,
} from "./slack-message-outbox-test-support";
import {
  setUpSlackMentionProject,
  slackMessagesIn,
  type SlackMentionProject,
} from "./slack-mention-test-support";

let harness: SlackEventsHarness | null = null;

afterEach(async () => {
  harness?.appContext.slackDirectory.clear();
  await harness?.stop();
  harness = null;
});

const setUp = async () => {
  const project = await setUpSlackMentionProject();
  harness = project.h;
  return project;
};

const kindsIn = async (thread: Thread) =>
  (await slackMessagesIn(thread.orderingKey))
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
    .map((each) => (each.payloadJson as { kind: string }).kind);

const sendAll = async (project: SlackMentionProject, thread: Thread) =>
  await drain(project, await idsIn(thread.orderingKey));

const answerIdsOf = async (taskRunId: string) =>
  (
    await getDb()
      .select()
      .from(conversationMessages)
      .where(eq(conversationMessages.taskRunId, taskRunId))
  ).map((each) => parseUuidV7(each.id));

const loadTask = async (project: SlackMentionProject, taskId: string) => {
  const task = await project.h.appContext.taskRepo.load(parseUuidV7(taskId));
  if (!task) throw new Error(`Expected Task ${taskId}`);
  return task;
};

const failRun = async (project: SlackMentionProject, taskRunId: string) => {
  const claimToken = await project.claim(taskRunId);
  await unwrapAsync(
    project.apiClient.api["task-runs"]({ taskRunId }).completions.post(
      {
        claimToken,
        status: "failed",
        resultJson: null,
        errorJson: { name: "Error", message: "boom" },
      },
      { headers: project.headers },
    ),
  );
};

const runOf = async (taskId: string) => {
  const [run] = await getDb()
    .select()
    .from(taskRuns)
    .where(eq(taskRuns.taskId, taskId));
  if (!run) throw new Error(`Expected a run of Task ${taskId}`);
  return run;
};

/** A chat started from Scarn's web side: its Task and first run. */
const startWebChat = async (project: SlackMentionProject, body: string) => {
  const conversation = await unwrapAsync(
    project.apiClient.api
      .projects({ projectId: project.projectId })
      .conversations.post({ body }, { headers: project.headers }),
  );
  const [task] = await getDb()
    .select()
    .from(tasks)
    .where(eq(tasks.conversationId, conversation.id));
  if (!task) throw new Error("Expected the chat's Task");
  return { taskId: task.id, runId: (await runOf(task.id)).id };
};

const slackMessagesOfProject = (projectId: UuidV7) =>
  getDb()
    .select()
    .from(outboxMessages)
    .where(
      and(
        eq(outboxMessages.topic, SLACK_MESSAGE_TOPIC),
        eq(outboxMessages.projectId, projectId),
      ),
    );

describe("a Slack thread hears how its chat's Task ended", () => {
  test("an answer posts once, even when its ending transaction runs again", async () => {
    const project = await setUp();
    const thread = await startThread(project);
    await project.answer(thread.run.id, "Checkout is in cart.ts.");
    const [messageId] = await answerIdsOf(thread.run.id);
    if (!messageId) throw new Error("Expected the answer's agent message");

    const task = await loadTask(project, thread.task.id);
    await getDb().transaction((tx) =>
      project.h.appContext.slackThreadReply.answered(task, messageId, tx),
    );
    await sendAll(project, thread);
    await sendAll(project, thread);

    expect(await kindsIn(thread)).toEqual(["ack", "answer"]);
    const texts = postedIn(project, thread.ts).map((each) => each.text);
    expect(texts).toHaveLength(2);
    expect(texts[1]).toStartWith("Checkout is in cart.ts.");
  });

  test("an answer whose run pushed a branch names it", async () => {
    const project = await setUp();
    const thread = await startThread(project);
    const taskRunId = thread.run.id;
    const claimToken = await project.claim(taskRunId);
    await project.workerContext(taskRunId, claimToken);
    await unwrapAsync(
      project.apiClient.api["task-runs"]({ taskRunId }).yields.post(
        {
          claimToken,
          message: "Fixed it.",
          workBranch: "scarn/fix-checkout",
          headCommit: "b".repeat(40),
        },
        { headers: project.headers },
      ),
    );
    await sendAll(project, thread);

    const answer = postedIn(project, thread.ts)[1];
    expect(answer?.text).toStartWith("Fixed it.");
    expect(JSON.stringify(answer?.blocks)).toContain("scarn/fix-checkout");
  });

  test("a failure with no retry left posts once", async () => {
    const project = await setUp();
    const thread = await startThread(project);
    await failRun(project, thread.run.id);
    const task = await loadTask(project, thread.task.id);
    expect(task.status).toBe("failed");

    await getDb().transaction((tx) =>
      project.h.appContext.slackThreadReply.failed(
        task,
        parseUuidV7(thread.run.id),
        tx,
      ),
    );
    await sendAll(project, thread);
    await sendAll(project, thread);

    expect(await kindsIn(thread)).toEqual(["ack", "failed"]);
    const posted = postedIn(project, thread.ts);
    expect(posted).toHaveLength(2);
    expect(posted[1]?.text).toStartWith("❌");
  });

  test("a failure that queues a retry posts nothing", async () => {
    const project = await setUp();
    const thread = await startThread(project);
    await getDb()
      .update(tasks)
      .set({ retryJson: [{ on: ["Error"], maxAttempts: 2 }] })
      .where(eq(tasks.id, thread.task.id));
    await failRun(project, thread.run.id);

    const runs = await getDb()
      .select()
      .from(taskRuns)
      .where(eq(taskRuns.taskId, thread.task.id));
    expect(runs).toHaveLength(2);
    expect(await kindsIn(thread)).toEqual(["ack"]);
  });

  test("a cancel posts once and names who cancelled", async () => {
    const project = await setUp();
    const thread = await startThread(project);
    await unwrapAsync(
      project.apiClient.api
        .tasks({ taskId: thread.task.id })
        .cancel.post(undefined, { headers: project.headers }),
    );
    const task = await loadTask(project, thread.task.id);
    expect(task.status).toBe("cancelled");

    await getDb().transaction((tx) =>
      project.h.appContext.slackThreadReply.cancelled(
        task,
        project.ownerId,
        tx,
      ),
    );
    await sendAll(project, thread);
    await sendAll(project, thread);

    expect(await kindsIn(thread)).toEqual(["ack", "cancelled"]);
    const posted = postedIn(project, thread.ts);
    expect(posted).toHaveLength(2);
    expect(posted[1]?.text).toMatch(/^Cancelled by user-/u);
  });

  test("a follow-up sent from Scarn posts its answer after the first, in the same thread", async () => {
    const project = await setUp();
    const thread = await startThread(project);
    await project.answer(thread.run.id, "First answer.");
    const conversationId = thread.task.conversationId;
    if (!conversationId) throw new Error("Expected the chat's conversation");

    await unwrapAsync(
      project.apiClient.api
        .conversations({ conversationId })
        .messages.post({ body: "And then?" }, { headers: project.headers }),
    );
    const [followUp] = (
      await getDb()
        .select()
        .from(tasks)
        .where(eq(tasks.conversationId, conversationId))
    ).filter((each) => each.id !== thread.task.id);
    if (!followUp) throw new Error("Expected a follow-up Task");
    await project.answer((await runOf(followUp.id)).id, "Second answer.");
    await sendAll(project, thread);

    expect(await kindsIn(thread)).toEqual(["ack", "answer", "answer"]);
    const texts = postedIn(project, thread.ts).map((each) => each.text);
    expect(texts).toHaveLength(3);
    expect(texts[1]).toStartWith("First answer.");
    expect(texts[2]).toStartWith("Second answer.");
  });

  test("a chat with no Slack thread enqueues no slack.message", async () => {
    const project = await setUp();
    const answered = await startWebChat(project, "How does checkout work?");
    await project.answer(answered.runId, "In cart.ts.");
    expect((await loadTask(project, answered.taskId)).status).toBe("succeeded");

    const failed = await startWebChat(project, "And payments?");
    await failRun(project, failed.runId);
    expect((await loadTask(project, failed.taskId)).status).toBe("failed");

    const cancelled = await startWebChat(project, "And refunds?");
    await unwrapAsync(
      project.apiClient.api
        .tasks({ taskId: cancelled.taskId })
        .cancel.post(undefined, { headers: project.headers }),
    );

    expect(await slackMessagesOfProject(project.projectId)).toEqual([]);
  });
});
