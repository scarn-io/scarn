/**
 * Phase 8 of `docs/plans/slack-mention-pipelines.md`: the Slack integration
 * detail lists the automations that handle mentions (decision 18), and a
 * run a mention started shows its sender and the rules the mention also
 * matched (decision 20).
 */
import { describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { slackInboundEvents } from "@/lib/db/schema";
import { uniqueKey } from "tests/pipeline-definitions/automation/integration/automation-runner-test-support";
import { unwrapAsync } from "tests/utils";
import {
  runIdOf,
  setUpMentionPipelineProject,
  stopHarnessAfterEach,
  type MentionPipelineProject,
} from "./slack-mention-pipeline-test-support";

stopHarnessAfterEach();

const slackItem = (p: MentionPipelineProject) =>
  p.apiClient.api
    .projects({ projectId: p.projectId })
    .integrations({ integrationId: p.integrationId }).slack;

const detailOf = async (p: MentionPipelineProject) =>
  await unwrapAsync(slackItem(p).get({ headers: p.headers }));

const automationIdOf = async (p: MentionPipelineProject, key: string) => {
  const automation = await p.h.appContext.automationRepo.findByKey(
    p.projectId,
    key,
  );
  if (!automation) {
    throw new Error(`No automation ${key}`);
  }
  return automation.id;
};

describe("the Slack integration's handling automations", () => {
  test("none when no automation has a slack.mention rule", async () => {
    const p = await setUpMentionPipelineProject();

    expect((await detailOf(p)).handlingAutomations).toEqual([]);
  });

  test("one enabled automation", async () => {
    const p = await setUpMentionPipelineProject();
    const key = uniqueKey("mentions");
    await p.publishMentionAutomation(key);

    expect((await detailOf(p)).handlingAutomations).toEqual([
      { id: await automationIdOf(p, key), key, title: null, enabled: true },
    ]);
  });

  test("two enabled automations, both in key order", async () => {
    const p = await setUpMentionPipelineProject();
    const first = `a-${uniqueKey("mentions")}`;
    const second = `b-${uniqueKey("mentions")}`;
    await p.publishMentionAutomation(second);
    await p.publishMentionAutomation(first);

    expect(
      (await detailOf(p)).handlingAutomations.map(({ key, enabled }) => ({
        key,
        enabled,
      })),
    ).toEqual([
      { key: first, enabled: true },
      { key: second, enabled: true },
    ]);
  });

  test("a disabled automation shows as disabled", async () => {
    const p = await setUpMentionPipelineProject();
    const key = uniqueKey("mentions");
    await p.publishMentionAutomation(key, undefined, { enabled: false });

    expect((await detailOf(p)).handlingAutomations).toEqual([
      { id: await automationIdOf(p, key), key, title: null, enabled: false },
    ]);
  });

  test("PATCH takes channels alone, lists the automations and refuses settings", async () => {
    const p = await setUpMentionPipelineProject();
    const key = uniqueKey("mentions");
    await p.publishMentionAutomation(key);

    const saved = await unwrapAsync(
      slackItem(p).patch(
        { channels: [{ channelId: "C0GENERAL" }] },
        { headers: p.headers },
      ),
    );
    expect(saved.integration.channels.map((c) => c.channelId)).toEqual([
      "C0GENERAL",
    ]);
    expect(saved.handlingAutomations.map((a) => a.key)).toEqual([key]);
    expect(saved).not.toHaveProperty("effective");
    expect(saved.integration).not.toHaveProperty("settings");

    const withSettings = await slackItem(p).patch(
      {
        channels: [{ channelId: "C0GENERAL" }],
        settings: {},
      } as unknown as { channels: { channelId: string }[] },
      { headers: p.headers },
    );
    expect(withSettings.error?.status).toBe(422);
  });
});

describe("a mention-started run's detail", () => {
  const startWithTwoMatches = async () => {
    const p = await setUpMentionPipelineProject();
    const first = `a-${uniqueKey("mentions")}`;
    const second = `b-${uniqueKey("mentions")}`;
    await p.publishMentionAutomation(second);
    await p.publishMentionAutomation(first);
    p.h.slack.addUser({ id: "U0ADA", displayName: "Ada" });
    const { event, row } = await p.postMention({ user: "U0ADA" });
    return { p, first, second, event, runId: runIdOf(row) };
  };

  test("shows the sender and the automation the first match won over", async () => {
    const { p, first, second, runId } = await startWithTwoMatches();

    const run = await p.runOf(runId);

    expect(run.startedBy).toMatchObject({
      kind: "integration",
      integrationId: p.integrationId,
      slack: { senderName: "Ada" },
    });
    const [row] = await p.runsOfProject();
    expect(row?.startedByAutomationId).toBe(await automationIdOf(p, first));
    expect(run.alsoMatched).toEqual([`${second}/answer`]);
  });

  test("once the inbound event is pruned, the sender is null and alsoMatched empty", async () => {
    const { p, event, runId } = await startWithTwoMatches();
    const [run] = await p.runsOfProject();
    expect(run?.startedBySlackEventId).not.toBeNull();
    await getDb()
      .delete(slackInboundEvents)
      .where(eq(slackInboundEvents.eventId, run?.startedBySlackEventId ?? ""));

    const detail = await p.runOf(runId);

    expect(detail.startedBy).toMatchObject({
      kind: "integration",
      slack: { senderName: null, channelId: event.channel },
    });
    expect(detail.alsoMatched).toEqual([]);
  });
});
