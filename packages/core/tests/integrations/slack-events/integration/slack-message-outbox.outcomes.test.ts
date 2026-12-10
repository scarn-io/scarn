/**
 * Phase 7 of `docs/plans/slack-integration.md`: how the `slack.message`
 * sender maps Slack's answers to outbox outcomes: ordering behind a failed
 * ack, gone references, channel and auth errors, outages and timeouts.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import type { UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { projectIntegrations, slackInstallations } from "@/lib/db/schema";
import { unwrapAsync } from "tests/utils";
import { AnalyticsEvents } from "@scarn/observability/analytics/events";
import type { SlackEventsHarness } from "./slack-events-test-support";
import {
  HOUR_MS,
  agentMessage,
  drain,
  enqueue,
  idsIn,
  postedIn,
  row,
  startThread,
} from "./slack-message-outbox-test-support";
import {
  CHANNEL,
  setUpSlackMentionProject,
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

describe("the slack.message outcomes", () => {
  test("On it posts before the first answer even when the ack's first attempt fails", async () => {
    const project = await setUp();
    project.h.slack.failNext("chat.postMessage", {
      kind: "server_error",
      status: 503,
    });
    const thread = await startThread(project);
    const [ackId] = await idsIn(thread.orderingKey);
    await drain(project, [ackId as UuidV7]);
    expect(await row(ackId as UuidV7)).toMatchObject({
      status: "pending",
      lastErrorCode: "slack_http_503",
    });

    const messageId = await agentMessage(project, thread, "Here you go.");
    const answerId = await enqueue(project, thread, {
      kind: "answer",
      ref: messageId,
    });
    await drain(project, [ackId as UuidV7, answerId]);
    expect(postedIn(project, thread.ts)).toEqual([]);

    project.h.clock.offsetMs += HOUR_MS;
    await drain(project, [ackId as UuidV7, answerId]);
    const texts = postedIn(project, thread.ts).map((each) => each.text);
    expect(texts).toHaveLength(2);
    expect(texts[0]).toStartWith("On it");
    expect(texts[1]).toStartWith("Here you go.");
    const sent = project.h.analytics
      .callsFor(AnalyticsEvents.SlackReplySent)
      .map((call) => call.properties);
    expect(sent).toContainEqual({ kind: "ack", attempts: 2 });
    expect(sent).toContainEqual({ kind: "answer", attempts: 1 });
  });

  test("a reply for a deleted Conversation is cancelled, not posted", async () => {
    const project = await setUp();
    const thread = await startThread(project);
    await drain(project, await idsIn(thread.orderingKey));
    const messageId = await agentMessage(project, thread, "An answer.");
    const answerId = await enqueue(project, thread, {
      kind: "answer",
      ref: messageId,
    });
    await unwrapAsync(
      project.apiClient.api
        .conversations({ conversationId: thread.task.conversationId ?? "" })
        .delete(undefined, { headers: project.headers }),
    );
    await drain(project, [answerId]);

    expect((await row(answerId))?.status).toBe("cancelled");
    expect(postedIn(project, thread.ts)).toHaveLength(1);
  });

  test("not_in_channel fails without retrying and surfaces on the integration's card", async () => {
    const project = await setUp();
    project.h.slack.addChannel({ id: CHANNEL, name: "general", members: [] });
    const thread = await startThread(project);
    const ids = await idsIn(thread.orderingKey);
    await drain(project, ids);

    expect((await row(ids[0] as UuidV7))?.status).toBe("failed");
    expect((await row(ids[0] as UuidV7))?.lastErrorCode).toBe("not_in_channel");
    const [card] = await project.listed();
    expect(card?.lastError).toContain("isn't in the channel");
  });

  test("token_revoked fails and marks the installation revoked; later messages are cancelled", async () => {
    const project = await setUp();
    project.h.slack.failNext("reactions.add", {
      kind: "slack_error",
      error: "token_revoked",
    });
    const thread = await startThread(project);
    const ids = await idsIn(thread.orderingKey);
    await drain(project, ids);

    expect((await row(ids[0] as UuidV7))?.status).toBe("failed");
    const [installation] = await getDb()
      .select()
      .from(slackInstallations)
      .where(eq(slackInstallations.id, project.installationId));
    expect(installation?.status).toBe("revoked");
    expect(installation?.botTokenCiphertext).toBeNull();
    const [integration] = await getDb()
      .select()
      .from(projectIntegrations)
      .where(
        eq(projectIntegrations.slackInstallationId, project.installationId),
      );
    expect(integration?.status).toBe("error");

    const cancelledId = await enqueue(project, thread, {
      kind: "cancelled",
      ref: thread.task.id,
      byUserId: null,
    });
    await drain(project, [cancelledId]);
    expect((await row(cancelledId))?.status).toBe("cancelled");
    expect(postedIn(project, thread.ts)).toEqual([]);
  });

  test("a Slack outage is retried, honours Retry-After, and gives up after 24 h", async () => {
    const project = await setUp();
    project.h.slack.failNext("reactions.add", {
      kind: "rate_limited",
      retryAfterSeconds: 120,
    });
    const started = Date.now() + project.h.clock.offsetMs;
    const thread = await startThread(project);
    const [ackId] = (await idsIn(thread.orderingKey)) as [UuidV7];
    await drain(project, [ackId]);
    const limited = await row(ackId);
    expect(limited?.status).toBe("pending");
    expect(limited?.lastErrorCode).toBe("slack_rate_limited");
    expect(
      (limited?.nextAttemptAt.getTime() ?? 0) - started,
    ).toBeGreaterThanOrEqual(119_000);

    for (let attempt = 0; attempt < 30; attempt += 1) {
      project.h.slack.failNext("reactions.add", {
        kind: "server_error",
        status: 503,
      });
      project.h.clock.offsetMs += HOUR_MS;
      await drain(project, [ackId]);
      if ((await row(ackId))?.status !== "pending") break;
    }

    const gaveUp = await row(ackId);
    expect(gaveUp?.status).toBe("failed");
    expect(
      (gaveUp?.attempts ?? 0) <= 20 && project.h.clock.offsetMs <= 25 * HOUR_MS,
    ).toBe(true);
    expect(postedIn(project, thread.ts)).toEqual([]);
    const [integration] = await getDb()
      .select()
      .from(projectIntegrations)
      .where(eq(projectIntegrations.id, project.integrationId));
    expect(integration?.lastError).toBeNull();
  });

  test("a timeout is an unknown outcome, retried once", async () => {
    const project = await setUp({ slackApiTimeoutMs: 200 });
    project.h.slack.failNext("chat.postMessage", { kind: "hang" });
    const thread = await startThread(project);
    const [ackId] = (await idsIn(thread.orderingKey)) as [UuidV7];
    await drain(project, [ackId]);
    expect(await row(ackId)).toMatchObject({
      status: "pending",
      lastErrorCode: "unknown_outcome",
      lastErrorMessage: "slack_timeout",
    });

    project.h.slack.failNext("chat.postMessage", { kind: "hang" });
    project.h.clock.offsetMs += HOUR_MS;
    await drain(project, [ackId]);
    expect(await row(ackId)).toMatchObject({
      status: "failed",
      lastErrorCode: "unknown_outcome",
    });
  });
});
