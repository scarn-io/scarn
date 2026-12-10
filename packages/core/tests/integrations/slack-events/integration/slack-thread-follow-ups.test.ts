/**
 * Phase 8 of `docs/plans/slack-integration.md`: an `@scarn` in a thread that
 * already has a Conversation is a message in it (`sendMessage`'s rules,
 * `conversations-never-end.md` decision 15), authored by its Slack sender
 * and acknowledged with a 👀 reaction.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { slackChannels, slackThreads, taskRuns } from "@/lib/db/schema";
import { trackingObjectStore } from "tests/tasks/task/integration/hand-over-test-support";
import { unwrapAsync } from "tests/utils";
import type { SlackEventsHarness } from "./slack-events-test-support";
import {
  drain,
  idsIn,
  postedIn,
  startThread,
} from "./slack-message-outbox-test-support";
import {
  conversationOf,
  failRun,
  followUpTaskOf,
  liveRunsIn,
  messagesIn,
  onlyRunOf,
  postInThread,
  runsOf,
  tasksIn,
  yieldRun,
} from "./slack-thread-follow-up-test-support";
import {
  CHANNEL,
  ephemeralsTo,
  setUpSlackMentionProject,
  slackMessagesIn,
} from "./slack-mention-test-support";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

let harness: SlackEventsHarness | null = null;

afterEach(async () => {
  harness?.appContext.slackDirectory.clear();
  await harness?.stop();
  harness = null;
});

const setUp = async () => {
  const objectStore = trackingObjectStore();
  const project = await setUpSlackMentionProject({
    objectStore: objectStore.store,
  });
  harness = project.h;
  return project;
};

describe("an @scarn in a thread that has a chat", () => {
  test("after the answer, starts a follow-up in the same Conversation that restores the session, and its answer posts", async () => {
    const project = await setUp();
    const thread = await startThread(project);
    const sessionKey = await yieldRun(project, thread.run.id, "First answer.", {
      saveSession: true,
    });

    const { ts, row } = await postInThread(project, thread, {
      text: "<@U0SCARN> and the tests?",
    });

    expect(row.status).toBe("followed_up");
    const followUp = await followUpTaskOf(thread, row.taskId);
    expect(followUp.previousTaskId).toBe(thread.task.id);
    expect(followUp.status).toBe("queued");
    expect(followUp.startedByIntegrationId).toBe(project.integrationId);
    const followUpRun = await onlyRunOf(followUp.id);
    const claimToken = await project.claim(followUpRun.id);
    const context = await project.workerContext(followUpRun.id, claimToken);
    expect(context.restoreSession?.downloadUrl).toContain(sessionKey ?? "");
    expect(context.restoreSession?.message).toContain("and the tests?");

    await yieldRun(project, followUpRun.id, "Second answer.", { claimToken });
    await drain(project, await idsIn(thread.orderingKey));

    const texts = postedIn(project, thread.ts).map((each) => each.text);
    expect(texts).toHaveLength(3);
    expect(texts[1]).toStartWith("First answer.");
    expect(texts[2]).toStartWith("Second answer.");
    expect(
      project.h.slack.reactions.filter((each) => each.timestamp === ts),
    ).toHaveLength(1);
    expect(
      await getDb()
        .select()
        .from(slackThreads)
        .where(eq(slackThreads.conversationId, conversationOf(thread))),
    ).toHaveLength(1);
  });

  test("while a turn runs, creates one follow-up waiting for its turn that runs when the turn ends", async () => {
    const project = await setUp();
    const thread = await startThread(project);
    const claimToken = await project.claim(thread.run.id);
    await project.workerContext(thread.run.id, claimToken);

    const first = await postInThread(project, thread, {
      text: "<@U0SCARN> also check payments",
    });
    const second = await postInThread(project, thread, {
      text: "<@U0SCARN> and refunds",
    });

    expect(first.row.status).toBe("followed_up");
    expect(second.row.status).toBe("followed_up");
    expect(second.row.taskId).toBe(first.row.taskId);
    const followUp = await followUpTaskOf(thread, first.row.taskId);
    expect(followUp.status).toBe("waiting_for_turn");
    expect(await tasksIn(thread)).toHaveLength(2);
    expect((await liveRunsIn(thread)).map((run) => run.id)).toEqual([
      thread.run.id,
    ]);

    await unwrapAsync(
      project.apiClient.api["task-runs"]({
        taskRunId: thread.run.id,
      }).yields.post(
        { claimToken, message: "Checkout is in cart.ts." },
        { headers: project.headers },
      ),
    );

    const [started] = await runsOf(followUp.id);
    expect(started?.status).toBe("queued");
    expect((await liveRunsIn(thread)).map((run) => run.id)).toEqual([
      started?.id ?? "",
    ]);
  });

  test("from a second person is authored by them; the follow-up is still the integration's", async () => {
    const project = await setUp();
    project.h.slack.addUser({ id: "U0BOB", displayName: "Bob" });
    const thread = await startThread(project);
    await project.answer(thread.run.id, "First answer.");

    const { row } = await postInThread(project, thread, {
      user: "U0BOB",
      text: "<@U0SCARN> what about mobile?",
    });

    const followUp = await followUpTaskOf(thread, row.taskId);
    expect(followUp.startedByIntegrationId).toBe(project.integrationId);
    expect(followUp.startedByUserId).toBeNull();
    const last = (await messagesIn(thread)).at(-1);
    expect(last?.authorKind).toBe("person");
    expect(last?.authorUserId).toBeNull();
    expect(last?.authorExternalJson).toEqual({
      provider: "slack",
      id: "U0BOB",
      displayName: "Bob",
    });
    const run = await onlyRunOf(followUp.id);
    const context = await project.workerContext(
      run.id,
      await project.claim(run.id),
    );
    expect(context.agentPrompt.promptText).toContain("Bob (via slack):");
    expect(context.agentPrompt.promptText).toContain("what about mobile?");
  });

  test("with git credentials on, the follow-up starts on the branch the previous answer pushed", async () => {
    const project = await setUp();
    await project.setSettings({ git: { gitCredentials: "auto" } });
    const thread = await startThread(project);
    const headCommit = "c".repeat(40);
    await yieldRun(project, thread.run.id, "Pushed a fix.", {
      workBranch: "scarn/fix-checkout",
      headCommit,
    });

    const { row } = await postInThread(project, thread, {
      text: "<@U0SCARN> now add a test",
    });

    const run = await onlyRunOf((await followUpTaskOf(thread, row.taskId)).id);
    expect(run.baseBranch).toBe("scarn/fix-checkout");
    expect(run.baseCommit).toBe(headCommit);
  });

  test("after the Task failed, starts a follow-up whose worker context has the whole thread", async () => {
    const project = await setUp();
    const thread = await startThread(
      project,
      "<@U0SCARN> why is checkout slow?",
    );
    await failRun(project, thread.run.id);

    const { row } = await postInThread(project, thread, {
      text: "<@U0SCARN> try again with the profiler",
    });

    expect(row.status).toBe("followed_up");
    const followUp = await followUpTaskOf(thread, row.taskId);
    expect(followUp.previousTaskId).toBe(thread.task.id);
    const run = await onlyRunOf(followUp.id);
    const context = await project.workerContext(
      run.id,
      await project.claim(run.id),
    );
    expect(context.agentPrompt.promptText).toContain("why is checkout slow?");
    expect(context.agentPrompt.promptText).toContain(
      "try again with the profiler",
    );
  });

  test("in a thread whose concurrency group is full, gets the busy ephemeral and stores nothing", async () => {
    const project = await setUp();
    await project.setSettings({
      concurrency: { limit: { max: 1, waiting: 0 }, group: null },
    });
    const thread = await startThread(project);
    await project.answer(thread.run.id, "First answer.");
    await startThread(project);
    const messagesBefore = await messagesIn(thread);

    const { row } = await postInThread(project, thread);

    expect(row.status).toBe("rejected");
    expect(row.reason).toBe("concurrency_group_full");
    expect(await tasksIn(thread)).toHaveLength(1);
    expect(await messagesIn(thread)).toEqual(messagesBefore);
    const ephemerals = await ephemeralsTo(project.h.slack.teamId, thread.ts);
    expect(ephemerals.map((each) => each.payloadJson)).toEqual([
      expect.objectContaining({ reason: "concurrency_group_full" }),
    ]);
  });

  test("a week later, after the saved session expired, still answers with the transcript", async () => {
    const project = await setUp();
    const thread = await startThread(project);
    await yieldRun(project, thread.run.id, "Checkout is in cart.ts.", {
      saveSession: true,
    });
    await getDb()
      .update(taskRuns)
      .set({ sessionObjectKey: null, sessionSizeBytes: null })
      .where(eq(taskRuns.id, thread.run.id));
    const weekAgo = new Date(Date.now() - WEEK_MS);
    await getDb()
      .update(taskRuns)
      .set({ createdAt: weekAgo, completedAt: weekAgo })
      .where(eq(taskRuns.id, thread.run.id));

    const { row } = await postInThread(project, thread, {
      text: "<@U0SCARN> why did you say that?",
    });

    expect(row.status).toBe("followed_up");
    const run = await onlyRunOf((await followUpTaskOf(thread, row.taskId)).id);
    const context = await project.workerContext(
      run.id,
      await project.claim(run.id),
    );
    expect(context.restoreSession).toBeNull();
    expect(context.agentPrompt.promptText).toContain("Checkout is in cart.ts.");
    expect(context.agentPrompt.promptText).toContain("why did you say that?");
  });

  test("uses the settings the thread started with, not the integration's current ones", async () => {
    const project = await setUp();
    await project.setSettings({ instructions: "Be brief." });
    const thread = await startThread(project);
    await project.answer(thread.run.id, "First answer.");
    await project.setSettings({
      instructions: "Be thorough.",
      git: { gitCredentials: "auto" },
    });

    const { row } = await postInThread(project, thread);

    const followUp = await followUpTaskOf(thread, row.taskId);
    expect(followUp.chatConfigJson).toEqual(thread.task.chatConfigJson);
    expect(followUp.prompt).toBe("Be brief.");
    const run = await onlyRunOf(followUp.id);
    const context = await project.workerContext(
      run.id,
      await project.claim(run.id),
    );
    expect(context.runtime.repo).toMatchObject({ gitCredentials: "none" });
  });

  test("an empty request is refused and reaches no one", async () => {
    const project = await setUp();
    const thread = await startThread(project);
    await project.answer(thread.run.id, "First answer.");

    const { row } = await postInThread(project, thread, {
      text: "<@U0SCARN>",
    });

    expect(row.status).toBe("rejected");
    expect(row.reason).toBe("empty_request");
    expect(await tasksIn(thread)).toHaveLength(1);
  });

  test("once its channel is unmapped, is refused as not mapped", async () => {
    const project = await setUp();
    const thread = await startThread(project);
    await project.answer(thread.run.id, "First answer.");
    await getDb()
      .delete(slackChannels)
      .where(
        and(
          eq(slackChannels.slackIntegrationId, project.integrationId),
          eq(slackChannels.channelId, CHANNEL),
        ),
      );

    const { row } = await postInThread(project, thread);

    expect(row.status).toBe("rejected");
    expect(row.reason).toBe("channel_not_mapped");
    expect(await tasksIn(thread)).toHaveLength(1);
  });

  test("a message without @scarn is ignored, whatever the Task's state", async () => {
    const project = await setUp();
    const thread = await startThread(project);
    const plain = { type: "message", text: "thanks, that helps" };

    const whileQueued = await postInThread(project, thread, plain);
    const claimToken = await project.claim(thread.run.id);
    await project.workerContext(thread.run.id, claimToken);
    const whileRunning = await postInThread(project, thread, plain);
    await unwrapAsync(
      project.apiClient.api["task-runs"]({
        taskRunId: thread.run.id,
      }).yields.post(
        { claimToken, message: "Done." },
        { headers: project.headers },
      ),
    );
    const messagesAfterAnswer = await messagesIn(thread);
    const afterAnswer = await postInThread(project, thread, plain);

    for (const { row } of [whileQueued, whileRunning, afterAnswer]) {
      expect(row.status).toBe("ignored");
      expect(row.reason).toBe("unsupported_type");
    }
    expect(await tasksIn(thread)).toHaveLength(1);
    expect(await messagesIn(thread)).toEqual(messagesAfterAnswer);
    expect(
      (await messagesIn(thread)).filter((each) =>
        each.body.includes("thanks, that helps"),
      ),
    ).toEqual([]);
    expect(
      (await slackMessagesIn(thread.orderingKey)).map(
        (each) => (each.payloadJson as { kind: string }).kind,
      ),
    ).not.toContain("reaction");
  });
});
