import { eq } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import {
  SLACK_MESSAGE_TOPIC,
  slackMessageDedupeKey,
  type SlackMessagePayload,
} from "@/integrations/slack-events/contracts/slack-message-payload-stored";
import { getDb } from "@/lib/db";
import { outboxMessages, slackThreads } from "@/lib/db/schema";
import { uniqueKey } from "tests/pipeline-definitions/automation/integration/automation-runner-test-support";
import { drainOutbox } from "tests/support/drain-outbox";
import {
  runIdOf,
  type MentionPipelineProject,
} from "./slack-mention-pipeline-test-support";
import {
  CHANNEL,
  slackMessagesIn,
  type SlackMentionProject,
} from "./slack-mention-test-support";

/**
 * Helpers for the `slack.message` outbox tests. Every drain passes `ids`:
 * the database is shared.
 */

export const HOUR_MS = 60 * 60 * 1000;

export const uniqueTs = () =>
  `17653${String(Math.floor(Math.random() * 1e5)).padStart(5, "0")}.000100`;

/**
 * A mention in a new thread that starts the project's pipeline through a
 * `slack.mention` automation, leaving its `run_ack` in the outbox (not sent
 * yet). Returns the thread's ts, the run and the thread's ordering key.
 */
export const startThread = async (project: MentionPipelineProject) => {
  await project.publishMentionAutomation(uniqueKey("mentions"));
  const ts = uniqueTs();
  const { row: mention } = await project.postMention({ ts, event_ts: ts });
  return {
    ts,
    runId: runIdOf(mention),
    orderingKey: project.orderingKey(ts),
  };
};

export type Thread = Awaited<ReturnType<typeof startThread>>;

/** Enqueues a 👀 on a later mention in the thread. */
export const enqueueReaction = async (
  project: SlackMentionProject,
  thread: Thread,
  mentionTs: string,
): Promise<UuidV7> => {
  const payload: SlackMessagePayload = {
    installationId: project.installationId,
    channelId: CHANNEL,
    threadTs: thread.ts,
    kind: "reaction",
    ref: crypto.randomUUID(),
    mentionTs,
  };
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

/** The `slack.message` rows of the thread, oldest first: their kinds and payloads. */
export const payloadsIn = async (orderingKey: string) =>
  (await slackMessagesIn(orderingKey))
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
    .map((each) => each.payloadJson as SlackMessagePayload);

/** The ids of the thread's `slack.message` rows of `kind`, oldest first. */
export const idsOfKind = async (
  orderingKey: string,
  kind: SlackMessagePayload["kind"],
): Promise<UuidV7[]> =>
  (await slackMessagesIn(orderingKey))
    .filter((each) => (each.payloadJson as SlackMessagePayload).kind === kind)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
    .map((each) => parseUuidV7(each.id));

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
