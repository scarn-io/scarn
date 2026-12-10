/**
 * Phase 6a of `docs/plans/slack-integration.md`: an `@scarn` mention, posted
 * signed to the events route, starts a chat in the mapped channel's project
 * and enqueues its Slack replies on the outbox.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import {
  conversationMessages,
  environments,
  projectIntegrations,
  slackThreads,
} from "@/lib/db/schema";
import { uniqueEnvironmentName } from "tests/pipeline-definitions/environment/integration/environment-test-support";
import type { SlackEventsHarness } from "./slack-events-test-support";
import {
  CHANNEL,
  ephemeralsTo,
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

describe("a Slack mention starts a chat", () => {
  test("a mention in a mapped channel starts a chat Task the integration started", async () => {
    const { h, projectId, installationId, integrationId, listed } =
      await setUp();
    h.slack.addUser({ id: "U0ADA", displayName: "Ada", realName: "Ada L" });
    h.slack.addUser({ id: "U0BOB", displayName: "bob" });
    h.slack.addChannel({ id: "C0OPS", name: "ops" });
    expect((await listed())[0]).toMatchObject({
      setup: { firstMentionAccepted: false },
    });

    const mention = h.mention({
      user: "U0ADA",
      text: "<@U0SCARN> why does <#C0OPS> page <@U0BOB> &amp; <https://x.test|this>?",
    });
    const { eventId } = await h.postEvent({
      teamId: h.slack.teamId,
      event: mention,
    });
    await h.settle();

    const [row] = await h.rows(eventId);
    expect(row?.status).toBe("started");
    const started = await tasksOf(integrationId);
    expect(started).toHaveLength(1);
    const task = started[0];
    expect(row?.taskId).toBe(task?.id ?? "");
    expect(task?.projectId).toBe(projectId);
    expect(task?.startedByUserId).toBeNull();

    const messages = await getDb()
      .select()
      .from(conversationMessages)
      .where(
        eq(conversationMessages.conversationId, task?.conversationId ?? ""),
      );
    expect(messages).toHaveLength(1);
    expect(messages[0]?.body).toBe("why does #ops page @bob & https://x.test?");
    expect(messages[0]?.authorExternalJson).toEqual({
      provider: "slack",
      id: "U0ADA",
      displayName: "Ada",
    });

    const threadTs = mention.ts;
    const [thread] = await getDb()
      .select()
      .from(slackThreads)
      .where(
        and(
          eq(slackThreads.teamId, h.slack.teamId),
          eq(slackThreads.channelId, CHANNEL),
          eq(slackThreads.threadTs, threadTs),
        ),
      );
    expect(thread).toMatchObject({
      conversationId: task?.conversationId,
      slackIntegrationId: integrationId,
    });

    const orderingKey = `slack:${h.slack.teamId}:${CHANNEL}:${threadTs}`;
    const outbox = await slackMessagesIn(orderingKey);
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({
      dedupeKey: `ack:${task?.id ?? ""}`,
      orderingKey,
      projectId,
      schemaVersion: 1,
      payloadJson: {
        kind: "ack",
        installationId,
        channelId: CHANNEL,
        threadTs,
        ref: task?.id,
      },
    });

    expect((await listed())[0]).toMatchObject({
      setup: { firstMentionAccepted: true },
    });
  });

  test("a failed name lookup keeps the raw id, and names are cached", async () => {
    const { h, integrationId } = await setUp();
    h.slack.failNext("users.info", {
      kind: "slack_error",
      error: "user_not_found",
    });
    await h.postEvent({
      teamId: h.slack.teamId,
      event: h.mention({ user: "U0GHOST", text: "<@U0SCARN> hi" }),
    });
    await h.settle();
    h.slack.addUser({ id: "U0ADA", displayName: "Ada" });
    for (const ts of ["1765300001.000100", "1765300002.000100"]) {
      await h.postEvent({
        teamId: h.slack.teamId,
        event: h.mention({ user: "U0ADA", ts, text: "<@U0SCARN> hi" }),
      });
      await h.settle();
    }

    const messages = await Promise.all(
      (await tasksOf(integrationId)).map(async (task) => {
        const [message] = await getDb()
          .select()
          .from(conversationMessages)
          .where(
            eq(conversationMessages.conversationId, task.conversationId ?? ""),
          );
        return (message?.authorExternalJson as { displayName: string })
          .displayName;
      }),
    );
    expect(messages.sort()).toEqual(["Ada", "Ada", "U0GHOST"]);
    expect(
      h.slack
        .callsTo("users.info")
        .filter((call) => call.params["user"] === "U0ADA"),
    ).toHaveLength(1);
  });

  test("a mention in an unmapped channel is refused with an ephemeral", async () => {
    const { h, integrationId } = await setUp();
    const mention = h.mention({ channel: "C0ELSEWHERE" });
    const { eventId } = await h.postEvent({
      teamId: h.slack.teamId,
      event: mention,
    });
    await h.settle();

    const [row] = await h.rows(eventId);
    expect(row?.status).toBe("rejected");
    expect(row?.reason).toBe("channel_not_mapped");
    expect(await tasksOf(integrationId)).toEqual([]);
    const outbox = await slackMessagesIn(
      `slack:${h.slack.teamId}:C0ELSEWHERE:${mention.ts}`,
    );
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({
      dedupeKey: `ephemeral:${row?.id ?? ""}`,
      projectId: null,
      payloadJson: {
        kind: "ephemeral",
        channelId: "C0ELSEWHERE",
        user: mention.user,
        reason: "channel_not_mapped",
        ref: row?.id,
      },
    });
  });

  test("a mention with no request is refused with an ephemeral", async () => {
    const { h, integrationId } = await setUp();
    const mention = h.mention({ text: "  <@U0SCARN>  " });
    const { eventId } = await h.postEvent({
      teamId: h.slack.teamId,
      event: mention,
    });
    await h.settle();

    const [row] = await h.rows(eventId);
    expect(row?.status).toBe("rejected");
    expect(row?.reason).toBe("empty_request");
    expect(await tasksOf(integrationId)).toEqual([]);
    expect(await ephemeralsTo(h.slack.teamId, mention.ts)).toHaveLength(1);
  });

  test("a deleted environment refuses the mention and sets the integration's last error", async () => {
    const { h, integrationId, setSettings, publishEnvironment } = await setUp();
    const name = uniqueEnvironmentName();
    await publishEnvironment(name);
    await setSettings({ environment: { name } });
    await getDb()
      .update(environments)
      .set({ deletedAt: new Date() })
      .where(eq(environments.name, name));

    const mention = h.mention();
    const { eventId } = await h.postEvent({
      teamId: h.slack.teamId,
      event: mention,
    });
    await h.settle();

    const [row] = await h.rows(eventId);
    expect(row?.status).toBe("rejected");
    expect(row?.reason).toBe("environment_invalid");
    expect(await tasksOf(integrationId)).toEqual([]);
    const ephemerals = await ephemeralsTo(h.slack.teamId, mention.ts);
    expect(ephemerals).toHaveLength(1);
    expect(ephemerals[0]?.payloadJson).toMatchObject({
      reason: "environment_invalid",
      subject: name,
    });
    const [integration] = await getDb()
      .select()
      .from(projectIntegrations)
      .where(eq(projectIntegrations.id, integrationId));
    expect(integration?.lastError).toContain(name);
    expect(
      await getDb()
        .select()
        .from(slackThreads)
        .where(eq(slackThreads.slackIntegrationId, integrationId)),
    ).toEqual([]);
  });

  test("a full concurrency group with no room to wait refuses the mention, storing nothing", async () => {
    const { h, integrationId, setSettings } = await setUp();
    await setSettings({
      concurrency: { limit: { max: 1, waiting: 0 }, group: null },
    });

    const first = h.mention({ ts: "1765300010.000100" });
    const second = h.mention({ ts: "1765300020.000100" });
    const one = await h.postEvent({ teamId: h.slack.teamId, event: first });
    await h.settle();
    const two = await h.postEvent({ teamId: h.slack.teamId, event: second });
    await h.settle();

    expect((await h.rows(one.eventId))[0]?.status).toBe("started");
    const [row] = await h.rows(two.eventId);
    expect(row?.status).toBe("rejected");
    expect(row?.reason).toBe("concurrency_group_full");
    expect(await tasksOf(integrationId)).toHaveLength(1);
    const threads = await getDb()
      .select()
      .from(slackThreads)
      .where(eq(slackThreads.slackIntegrationId, integrationId));
    expect(threads.map((thread) => thread.threadTs)).toEqual([first.ts]);
    const outbox = await slackMessagesIn(
      `slack:${h.slack.teamId}:${CHANNEL}:${second.ts}`,
    );
    expect(outbox).toHaveLength(1);
    expect(outbox[0]?.payloadJson).toMatchObject({
      kind: "ephemeral",
      reason: "concurrency_group_full",
    });
  });

  test("the same event delivered twice starts one Task", async () => {
    const { h, integrationId } = await setUp();
    const event = h.mention();
    const eventId = h.uniqueId("Ev");
    await h.postEvent({ eventId, teamId: h.slack.teamId, event });
    await h.postEvent({ eventId, teamId: h.slack.teamId, event });
    await h.settle();

    expect(await tasksOf(integrationId)).toHaveLength(1);
    expect(await h.rows(eventId)).toHaveLength(1);
  });

  test("a mention in a thread that has a chat goes to the follow-up seam", async () => {
    const continued: string[] = [];
    const { h, integrationId } = await setUp({
      continueSlackThread: {
        handle: ({ thread }) => {
          continued.push(thread.threadTs);
          return Promise.resolve({
            status: "ignored",
            reason: "thread_follow_up_not_implemented",
            taskId: null,
          });
        },
      },
    });
    const root = h.mention();
    await h.postEvent({ teamId: h.slack.teamId, event: root });
    await h.settle();
    const { eventId } = await h.postEvent({
      teamId: h.slack.teamId,
      event: h.mention({ ts: "1765300099.000100", thread_ts: root.ts }),
    });
    await h.settle();

    const [row] = await h.rows(eventId);
    expect(row?.status).toBe("ignored");
    expect(row?.reason).toBe("thread_follow_up_not_implemented");
    expect(continued).toEqual([root.ts]);
    expect(await tasksOf(integrationId)).toHaveLength(1);
  });
});
