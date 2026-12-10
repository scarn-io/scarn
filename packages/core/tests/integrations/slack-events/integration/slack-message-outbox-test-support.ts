import { asc, eq } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import {
  SLACK_MESSAGE_TOPIC,
  slackMessageDedupeKey,
  slackMessageOrderingKey,
  type SlackMessagePayload,
} from "@/integrations/slack-events/contracts/slack-message-payload-stored";
import { getDb } from "@/lib/db";
import {
  conversationMessages,
  outboxMessages,
  slackThreads,
  taskRuns,
} from "@/lib/db/schema";
import { drainOutbox } from "tests/support/drain-outbox";
import {
  CHANNEL,
  slackMessagesIn,
  tasksOf,
  type SlackMentionProject,
} from "./slack-mention-test-support";

/**
 * Helpers for the `slack.message` outbox tests. A mention's after-commit
 * kick sends its ack during `settle()`, so a test that wants the ack to fail
 * queues the failure before the mention. Every drain passes `ids`: the
 * database is shared.
 */

export const HOUR_MS = 60 * 60 * 1000;

export const uniqueTs = () =>
  `17653${String(Math.floor(Math.random() * 1e5)).padStart(5, "0")}.000100`;

/** A mention in a new thread, settled: its Task, run and ack's outbox row. */
export const startThread = async (
  project: SlackMentionProject,
  text?: string,
) => {
  const { h, integrationId } = project;
  const ts = uniqueTs();
  const before = new Set((await tasksOf(integrationId)).map((task) => task.id));
  const event = h.mention({ ts, ...(text ? { text } : {}) });
  await h.postEvent({ teamId: h.slack.teamId, event });
  await h.settle();
  const task = (await tasksOf(integrationId)).find(
    (each) => !before.has(each.id),
  );
  if (!task) throw new Error("Expected the mention to start a Task");
  const [run] = await getDb()
    .select()
    .from(taskRuns)
    .where(eq(taskRuns.taskId, task.id));
  if (!run) throw new Error("Expected the chat's Task to have a run");
  const orderingKey = slackMessageOrderingKey({
    teamId: h.slack.teamId,
    channelId: CHANNEL,
    threadTs: ts,
  });
  return { ts, task, run, orderingKey };
};

export type Thread = Awaited<ReturnType<typeof startThread>>;

export const enqueue = async (
  project: SlackMentionProject,
  thread: Thread,
  message:
    | { kind: "answer" | "failed"; ref: string }
    | { kind: "cancelled"; ref: string; byUserId: string | null }
    | { kind: "reaction"; ref: string; mentionTs: string },
): Promise<UuidV7> => {
  const payload = {
    installationId: project.installationId,
    channelId: CHANNEL,
    threadTs: thread.ts,
    ...message,
  } as SlackMessagePayload;
  return await getDb().transaction((tx) =>
    project.h.appContext.outbox.enqueue(tx, {
      topic: SLACK_MESSAGE_TOPIC,
      dedupeKey: slackMessageDedupeKey(payload),
      orderingKey: thread.orderingKey,
      projectId: project.projectId,
      payload,
    }),
  );
};

export const idsIn = async (orderingKey: string): Promise<UuidV7[]> =>
  (await slackMessagesIn(orderingKey)).map((each) => parseUuidV7(each.id));

export const drain = async (project: SlackMentionProject, ids: UuidV7[]) =>
  await drainOutbox(project.h.appContext, { ids });

export const row = async (id: UuidV7) =>
  (
    await getDb().select().from(outboxMessages).where(eq(outboxMessages.id, id))
  )[0];

export const threadRow = async (project: SlackMentionProject, ts: string) =>
  (await getDb().select().from(slackThreads)).find(
    (each) => each.teamId === project.h.slack.teamId && each.threadTs === ts,
  );

export const postedIn = (project: SlackMentionProject, ts: string) =>
  project.h.slack.messages.filter(
    (message) => message.threadTs === ts && message.ephemeralUser === null,
  );

/** The agent message the answer refers to; its run reports `branch` pushed when given. */
export const agentMessage = async (
  project: SlackMentionProject,
  thread: Thread,
  body: string,
  branch: string | null = null,
): Promise<UuidV7> => {
  await project.answer(thread.run.id, body);
  if (branch !== null) {
    await getDb()
      .update(taskRuns)
      .set({ workBranch: branch, headCommit: "a".repeat(40) })
      .where(eq(taskRuns.id, thread.run.id));
  }
  const [message] = await getDb()
    .select()
    .from(conversationMessages)
    .where(eq(conversationMessages.taskRunId, thread.run.id))
    .orderBy(asc(conversationMessages.createdAt));
  if (!message) throw new Error("Expected the run to write an agent message");
  return parseUuidV7(message.id);
};
