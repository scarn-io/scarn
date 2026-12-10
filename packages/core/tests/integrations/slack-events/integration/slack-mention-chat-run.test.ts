/**
 * Phase 6 of `docs/plans/slack-integration.md`: the chat a mention starts,
 * as a worker claims and runs it, and as the Task page shows it.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { asc, eq, inArray } from "drizzle-orm";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { taskRuns, tasks, userNotifications, workItems } from "@/lib/db/schema";
import { uniqueEnvironmentName } from "tests/pipeline-definitions/environment/integration/environment-test-support";
import type { SlackEventsHarness } from "./slack-events-test-support";
import {
  CHANNEL,
  CHANNEL_NAME,
  setUpSlackMentionProject,
  slackMessagesIn,
  tasksOf,
} from "./slack-mention-test-support";

let harness: SlackEventsHarness | null = null;

afterEach(async () => {
  harness?.appContext.slackDirectory.clear();
  await harness?.stop();
  harness = null;
});

const setUp = async (
  options: Parameters<typeof setUpSlackMentionProject>[0] = {},
) => {
  const project = await setUpSlackMentionProject(options);
  harness = project.h;
  return project;
};

const runsOf = (taskIds: readonly string[]) =>
  getDb()
    .select()
    .from(taskRuns)
    .where(inArray(taskRuns.taskId, [...taskIds]))
    .orderBy(asc(taskRuns.turn), asc(taskRuns.attempt));

/** Posts a mention and waits for it; returns the event id and its Task. */
const mentionAndSettle = async (
  project: Awaited<ReturnType<typeof setUp>>,
  overrides: Record<string, unknown> = {},
) => {
  const { h, integrationId } = project;
  const before = new Set((await tasksOf(integrationId)).map((task) => task.id));
  const event = h.mention(overrides);
  const { eventId } = await h.postEvent({ teamId: h.slack.teamId, event });
  await h.settle();
  const task = (await tasksOf(integrationId)).find(
    (each) => !before.has(each.id),
  );
  return { event, eventId, task };
};

const startedChat = async (
  project: Awaited<ReturnType<typeof setUp>>,
  overrides: Record<string, unknown> = {},
) => {
  const started = await mentionAndSettle(project, overrides);
  if (!started.task) {
    throw new Error("Expected the mention to start a Task");
  }
  const [run] = await runsOf([started.task.id]);
  if (!run) {
    throw new Error("Expected the chat's Task to have a run");
  }
  return { ...started, task: started.task, taskRunId: run.id };
};

describe("the chat a Slack mention starts", () => {
  test("the agent's transcript and the Task page show the sender's name, channel and thread", async () => {
    const project = await setUp();
    project.h.slack.addUser({ id: "U0ADA", displayName: "Ada" });
    const chat = await startedChat(project, {
      user: "U0ADA",
      text: "<@U0SCARN> where does checkout live?",
    });

    const context = await project.workerContext(
      chat.taskRunId,
      await project.claim(chat.taskRunId),
    );
    expect(context.agentPrompt.promptText).toContain("Ada (via slack):");
    expect(context.agentPrompt.promptText).toContain(
      "where does checkout live?",
    );

    const view = await project.taskView(chat.task.id);
    expect(view.startedBy).toEqual({
      kind: "integration",
      integrationId: project.integrationId,
      provider: "slack",
      slack: {
        senderName: "Ada",
        channelId: CHANNEL,
        channelName: CHANNEL_NAME,
        permalink: `https://app.slack.com/client/${project.h.slack.teamId}/${CHANNEL}/thread/${CHANNEL}-${chat.event.ts}`,
      },
    });
  });

  test("a new integration runs read-only even when the project's chats get credentials; its own auto gives them", async () => {
    const project = await setUp();
    await project.setChatDefaults({ git: { gitCredentials: "auto" } });

    const readOnly = await startedChat(project, { ts: "1765300100.000100" });
    const readOnlyContext = await project.workerContext(
      readOnly.taskRunId,
      await project.claim(readOnly.taskRunId),
    );
    expect(readOnlyContext.runtime.repo).toMatchObject({
      mode: "readOnly",
      gitCredentials: "none",
    });

    await project.setSettings({ git: { gitCredentials: "auto" } });
    const withCredentials = await startedChat(project, {
      ts: "1765300200.000100",
    });
    const context = await project.workerContext(
      withCredentials.taskRunId,
      await project.claim(withCredentials.taskRunId),
    );
    expect(context.runtime.repo).toMatchObject({ gitCredentials: "auto" });
  });

  test("settings resolve per field: only instructions set keeps the project's environment", async () => {
    const project = await setUp();
    const name = uniqueEnvironmentName();
    await project.publishEnvironment(name);
    await project.setChatDefaults({ environment: { name } });
    await project.setSettings({ instructions: "Answer in one line." });

    const chat = await startedChat(project);

    expect(chat.task.prompt).toBe("Answer in one line.");
    const context = await project.workerContext(
      chat.taskRunId,
      await project.claim(chat.taskRunId),
    );
    expect(context.runtime.environment).toMatchObject({ kind: "named", name });
  });

  test("the chat config is resolved when the thread starts; later settings don't change it", async () => {
    const project = await setUp();
    await project.setSettings({ instructions: "Be brief." });
    const chat = await startedChat(project);
    const stored = chat.task.chatConfigJson;
    expect(stored).toMatchObject({ instructions: "Be brief." });

    await project.setSettings({
      instructions: "Be thorough.",
      git: { gitCredentials: "auto" },
    });

    const [task] = await getDb()
      .select()
      .from(tasks)
      .where(eq(tasks.id, chat.task.id));
    expect(task?.chatConfigJson).toEqual(stored);
    expect(task?.prompt).toBe("Be brief.");
  });

  test("ten new threads at once with no limit each start a Task with a queued run", async () => {
    const project = await setUp();
    const { h, integrationId } = project;
    const posted = await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        h.postEvent({
          teamId: h.slack.teamId,
          event: h.mention({
            ts: `17653003${String(index).padStart(2, "0")}.000100`,
          }),
        }),
      ),
    );
    await h.settle();

    for (const { eventId } of posted) {
      expect((await h.rows(eventId))[0]?.status).toBe("started");
    }
    const started = await tasksOf(integrationId);
    expect(started).toHaveLength(10);
    const runs = await runsOf(started.map((task) => task.id));
    expect(runs).toHaveLength(10);
    expect(new Set(runs.map((run) => run.status))).toEqual(new Set(["queued"]));
  });

  test("two mentions in one thread a moment apart leave one live run", async () => {
    const project = await setUp();
    const { h, integrationId } = project;
    const root = h.mention({ ts: "1765300400.000100" });
    const reply = h.mention({
      ts: "1765300400.000200",
      thread_ts: root.ts,
      text: "<@U0SCARN> and also this",
    });
    const [first, second] = await Promise.all([
      h.postEvent({ teamId: h.slack.teamId, event: root }),
      h.postEvent({ teamId: h.slack.teamId, event: reply }),
    ]);
    await h.settle();

    const rows = [
      ...(await h.rows(first.eventId)),
      ...(await h.rows(second.eventId)),
    ];
    expect(rows.map((row) => row.status).sort()).toEqual([
      "followed_up",
      "started",
    ]);
    const started = await tasksOf(integrationId);
    const runs = await runsOf(started.map((task) => task.id));
    expect(
      runs.filter((run) => ["queued", "running"].includes(run.status)),
    ).toHaveLength(1);
    const followedUp = rows.find((row) => row.status === "followed_up");
    const startedRow = rows.find((row) => row.status === "started");
    if (followedUp?.taskId === startedRow?.taskId) {
      expect(started).toHaveLength(1);
    } else {
      expect(started).toHaveLength(2);
      expect(
        started.find((task) => task.id === followedUp?.taskId)?.status,
      ).toBe("waiting_for_turn");
    }
  });

  test("max 1, waiting 1: the second Task waits and its ack refers to it", async () => {
    const project = await setUp();
    await project.setSettings({
      concurrency: { limit: { max: 1, waiting: 1 }, group: null },
    });
    await startedChat(project, { ts: "1765300500.000100" });
    const second = await mentionAndSettle(project, {
      ts: "1765300600.000100",
    });

    expect((await project.h.rows(second.eventId))[0]?.status).toBe("started");
    expect(second.task?.status).toBe("waiting_for_concurrency_slot");
    expect(await runsOf([second.task?.id ?? ""])).toEqual([]);
    const outbox = await slackMessagesIn(
      `slack:${project.h.slack.teamId}:${CHANNEL}:${second.event.ts}`,
    );
    expect(outbox).toHaveLength(1);
    expect(outbox[0]?.payloadJson).toMatchObject({
      kind: "ack",
      ref: second.task?.id,
    });
  });

  test("the Task ends succeeded at its answer, holds no group place and notifies no one", async () => {
    const project = await setUp();
    await project.setSettings({
      concurrency: { limit: { max: 1, waiting: 0 }, group: null },
    });
    const chat = await startedChat(project, { ts: "1765300700.000100" });

    await project.answer(chat.taskRunId, "Checkout lives in src/checkout.");

    const [task] = await getDb()
      .select()
      .from(tasks)
      .where(eq(tasks.id, chat.task.id));
    expect(task?.status).toBe("succeeded");
    expect(
      await getDb()
        .select()
        .from(userNotifications)
        .where(eq(userNotifications.taskId, chat.task.id)),
    ).toEqual([]);
    const next = await mentionAndSettle(project, { ts: "1765300800.000100" });
    expect((await project.h.rows(next.eventId))[0]?.status).toBe("started");
    expect(next.task?.status).toBe("queued");
  });

  test("a worker with a work-item filter doesn't claim the Task", async () => {
    const project = await setUp();
    const chat = await startedChat(project);
    const workItemId: UuidV7 = createUuidV7();
    await getDb()
      .insert(workItems)
      .values({
        id: workItemId,
        projectId: project.projectId,
        platform: "scarn",
        platformKey: `manual-${workItemId}`,
        title: "Unrelated item",
        description: "Not the chat",
      });

    const filtered = await project.claims({ workItemId });
    expect(filtered.map((each) => each.task.id)).not.toContain(chat.taskRunId);
    const [run] = await runsOf([chat.task.id]);
    expect(run?.status).toBe("queued");
  });
});
