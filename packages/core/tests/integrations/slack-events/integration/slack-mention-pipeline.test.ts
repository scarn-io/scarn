/**
 * Phase 3 of `docs/plans/slack-mentions-as-integration-events.md`: an
 * `@scarn` mention, posted signed to the events route, is dispatched like
 * a GitHub delivery (ADR 0042). Every matching `integrations.slack.mention`
 * rule in every project linked to the workspace fires with its first
 * matching route, one dispatch per rule, and nothing is posted to Slack.
 */
import { describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { DrizzleInboundEventRepo } from "@/integrations/inbound-events/infra/drizzle-inbound-event-repo";
import { getDb } from "@/lib/db";
import {
  outboxMessages,
  pipelineGraphs,
  pipelineRuns,
  projectIntegrations,
  tasks,
} from "@/lib/db/schema";
import { uniqueKey } from "tests/pipeline-definitions/automation/integration/automation-runner-test-support";
import { unwrapAsync } from "tests/utils";
import { CHANNEL } from "./slack-mention-test-support";
import {
  runIdOf,
  setUpMentionPipelineProject,
  stopHarnessAfterEach,
  type MentionPipelineProject,
} from "./slack-mention-pipeline-test-support";

stopHarnessAfterEach();

/** Nothing the mention could have sent to Slack: no outbox row of the project and no Slack call with the bot token. */
const expectNothingForSlack = async (p: MentionPipelineProject) => {
  expect(
    await getDb()
      .select()
      .from(outboxMessages)
      .where(eq(outboxMessages.projectId, p.projectId)),
  ).toEqual([]);
  expect(
    p.h.slack.calls.filter((call) => call.authorization === "bearer"),
  ).toEqual([]);
};

describe("a Slack mention fires every matching rule", () => {
  test("a pipeline target starts a run of the rule's automation with r.event.slack and r.event.payload, posting nothing", async () => {
    const p = await setUpMentionPipelineProject();
    const automationKey = uniqueKey("mentions");
    const pipeline = await p.createPipeline({
      type: "object",
      properties: {
        text: { type: "string" },
        threadKey: { type: "string" },
        channel: { type: "string" },
        blocks: { type: "array" },
      },
      required: ["text", "threadKey", "channel", "blocks"],
    });
    await p.publishMentionAutomation(automationKey, {
      routes: [
        p.pipelineRoute(pipeline.key, {
          args: {
            text: "event.slack.text",
            threadKey: "event.slack.threadTs",
            channel: "event.payload.channel",
            blocks: "event.payload.blocks",
          },
        }),
      ],
    });

    const { event, row } = await p.postMention({
      text: "<@U0SCARN> what's failing?",
      blocks: [{ type: "rich_text", block_id: "b1" }],
    });

    expect(row).toMatchObject({ status: "started", reason: null });
    const [dispatch, ...others] = await p.dispatchesOf(row);
    expect(others).toEqual([]);
    expect(dispatch).toMatchObject({
      projectId: p.projectId,
      ruleKey: "answer",
      outcome: "started",
      reason: null,
      taskId: null,
    });
    const runId = runIdOf(row);
    const run = await p.runOf(runId);
    expect(run).toMatchObject({
      runStatus: "active",
      input: {
        text: "what's failing?",
        threadKey: event.ts,
        channel: CHANNEL,
        blocks: [{ type: "rich_text", block_id: "b1" }],
      },
    });
    expect(run.startedBy).toMatchObject({
      kind: "automation",
      key: automationKey,
    });
    const [stored] = await getDb()
      .select()
      .from(pipelineRuns)
      .where(eq(pipelineRuns.id, runId));
    expect(stored).toMatchObject({
      startedByAutomationId: dispatch?.automationId,
      triggeredByUserId: null,
    });
    expect(stored?.startedByEventRuleId).not.toBeNull();
    expect(
      await new DrizzleInboundEventRepo().listProjectIdsWithStartedDispatch(
        "slack",
        [p.projectId],
      ),
    ).toEqual(new Set([p.projectId]));
    await expectNothingForSlack(p);
  });

  test("two matching automations both fire, each recording its dispatch", async () => {
    const p = await setUpMentionPipelineProject();
    const first = `a-${uniqueKey("mentions")}`;
    const second = `b-${uniqueKey("mentions")}`;
    await p.publishMentionAutomation(second);
    await p.publishMentionAutomation(first);

    const { row } = await p.postMention();

    const dispatches = await p.dispatchesOf(row);
    expect(dispatches).toHaveLength(2);
    expect(dispatches.map((each) => each.outcome)).toEqual([
      "started",
      "started",
    ]);
    expect(await p.runsOfProject()).toHaveLength(2);
    await expectNothingForSlack(p);
  });

  test("within a rule the first matching route fires", async () => {
    const p = await setUpMentionPipelineProject();
    await p.publishMentionAutomation(uniqueKey("mentions"), {
      routes: [p.stepRoute(), p.pipelineRoute()],
    });

    const { row } = await p.postMention();

    expect(await p.dispatchesOf(row)).toMatchObject([
      { outcome: "started", pipelineRunId: null },
    ]);
    expect(await p.runsOfProject()).toEqual([]);
  });

  test("a step target starts a Task", async () => {
    const p = await setUpMentionPipelineProject();
    await p.publishMentionAutomation(uniqueKey("mentions"), {
      routes: [p.stepRoute()],
    });

    const { row } = await p.postMention({ text: "<@U0SCARN> summarise" });

    const [dispatch] = await p.dispatchesOf(row);
    expect(dispatch).toMatchObject({ outcome: "started", pipelineRunId: null });
    if (!dispatch?.taskId) throw new Error("Expected a Task");
    const [task] = await getDb()
      .select()
      .from(tasks)
      .where(eq(tasks.id, dispatch.taskId));
    expect(task).toMatchObject({
      projectId: p.projectId,
      workItemId: null,
      startedByUserId: null,
      startedByAutomationId: dispatch.automationId,
      inputJson: { text: "summarise" },
    });
    expect(await p.runsOfProject()).toEqual([]);
    await expectNothingForSlack(p);
  });

  test("a pipeline target starts with the rule's conversation key and admission scope", async () => {
    const p = await setUpMentionPipelineProject();
    await p.publishMentionAutomation(uniqueKey("mentions"), undefined, {
      rule: {
        conversation: {
          key: { concat: [{ value: "slack:" }, "event.slack.threadTs"] },
        },
        concurrency: { max: 1, waiting: 1, key: "event.slack.threadTs" },
      },
    });

    const { event, row } = await p.postMention();

    const [stored] = await getDb()
      .select()
      .from(pipelineRuns)
      .where(eq(pipelineRuns.id, runIdOf(row)));
    expect(stored).toMatchObject({
      conversationKey: `slack:${event.ts}`,
      admissionScope: event.ts,
    });
  });

  test("a full thread records skipped: concurrency_full; another thread still starts", async () => {
    const p = await setUpMentionPipelineProject();
    await p.publishMentionAutomation(uniqueKey("mentions"), undefined, {
      rule: {
        concurrency: { max: 1, waiting: 0, key: "event.slack.threadTs" },
      },
    });
    const root = "1765300000.000100";

    const first = await p.postMention({ ts: root, event_ts: root });
    const second = await p.postMention({
      ts: "1765300001.000100",
      event_ts: "1765300001.000100",
      thread_ts: root,
    });
    const elsewhere = await p.postMention({
      ts: "1765300002.000100",
      event_ts: "1765300002.000100",
    });

    expect(await p.dispatchesOf(first.row)).toMatchObject([
      { outcome: "started" },
    ]);
    expect(await p.dispatchesOf(second.row)).toMatchObject([
      { outcome: "skipped", reason: "concurrency_full", pipelineRunId: null },
    ]);
    expect(second.row).toMatchObject({ status: "ignored", reason: null });
    expect(await p.dispatchesOf(elsewhere.row)).toMatchObject([
      { outcome: "started" },
    ]);
    expect(await p.runsOfProject()).toHaveLength(2);
    await expectNothingForSlack(p);
  });

  test("an empty request fires with empty text", async () => {
    const p = await setUpMentionPipelineProject();
    await p.publishMentionAutomation(uniqueKey("mentions"));

    const { row } = await p.postMention({ text: "  <@U0SCARN>  " });

    expect((await p.runOf(runIdOf(row))).input).toMatchObject({ text: "" });
  });
});

describe("which projects and rules a mention reaches", () => {
  test("two projects linked to one workspace both fire", async () => {
    const p = await setUpMentionPipelineProject();
    await p.publishMentionAutomation(uniqueKey("mentions"));
    const other = await p.linkAnotherProject();

    const { row } = await p.postMention();

    const dispatches = await p.dispatchesOf(row);
    expect(
      dispatches
        .map((each) => `${String(each.projectId)}:${each.outcome}`)
        .sort(),
    ).toEqual([`${p.projectId}:started`, `${other}:started`].sort());
    expect(
      await getDb().select().from(tasks).where(eq(tasks.projectId, other)),
    ).toHaveLength(1);
  });

  test("a rule whose when names another channel doesn't fire", async () => {
    const p = await setUpMentionPipelineProject();
    const onlyIn = (channelId: string) => ({
      routes: [
        p.pipelineRoute(p.pipeline.key, {
          when: {
            path: "event.slack.channelId",
            op: "equal",
            value: channelId,
          },
        }),
      ],
    });
    await p.publishMentionAutomation(uniqueKey("elsewhere"), onlyIn("C0OTHER"));
    await p.publishMentionAutomation(uniqueKey("random"), onlyIn("C0RANDOM"));

    const { row } = await p.postMention({ channel: "C0RANDOM" });

    const dispatches = await p.dispatchesOf(row);
    expect(dispatches.map((each) => each.outcome).sort()).toEqual([
      "skipped",
      "started",
    ]);
    expect(dispatches.find((each) => each.outcome === "skipped")?.reason).toBe(
      "no_target",
    );
    expect(await p.runsOfProject()).toHaveLength(1);
  });

  test("a workspace no project links records no_matching_project", async () => {
    const p = await setUpMentionPipelineProject();
    await p.publishMentionAutomation(uniqueKey("mentions"));
    await getDb()
      .update(projectIntegrations)
      .set({ status: "error" })
      .where(eq(projectIntegrations.id, p.integrationId));

    const { row } = await p.postMention();

    expect(row).toMatchObject({
      status: "ignored",
      reason: "no_matching_project",
    });
    expect(await p.dispatchesOf(row)).toEqual([]);
    expect(await p.runsOfProject()).toEqual([]);
  });

  test("no mention rule records no_rule", async () => {
    const p = await setUpMentionPipelineProject();

    const { row } = await p.postMention();

    expect(row).toMatchObject({ status: "ignored", reason: "no_rule" });
    expect(await p.dispatchesOf(row)).toEqual([]);
    await expectNothingForSlack(p);
  });

  test("a disabled automation doesn't fire", async () => {
    const p = await setUpMentionPipelineProject();
    await p.publishMentionAutomation(uniqueKey("mentions"), undefined, {
      enabled: false,
    });

    const { row } = await p.postMention();

    expect(row).toMatchObject({ status: "ignored", reason: "no_rule" });
    expect(await p.runsOfProject()).toEqual([]);
  });

  test("a start that fails records the rule's failure and posts nothing", async () => {
    const p = await setUpMentionPipelineProject();
    await p.publishMentionAutomation(uniqueKey("mentions"));
    await getDb()
      .update(pipelineGraphs)
      .set({ currentVersionId: null })
      .where(eq(pipelineGraphs.key, p.pipeline.key));

    const { row } = await p.postMention();

    const [dispatch, ...others] = await p.dispatchesOf(row);
    expect(others).toEqual([]);
    expect(dispatch).toMatchObject({ outcome: "failed", pipelineRunId: null });
    expect(dispatch?.reason).not.toBe("retryable_dispatch");
    expect(row).toMatchObject({ status: "rejected" });
    expect((await p.integrationRow())?.lastError).toBeNull();
    await expectNothingForSlack(p);
  });

  test("the same event delivered twice dispatches once", async () => {
    const p = await setUpMentionPipelineProject();
    await p.publishMentionAutomation(uniqueKey("mentions"));
    const event = p.h.mention();
    const eventId = p.h.uniqueId("Ev");
    await p.h.postEvent({ eventId, teamId: p.h.slack.teamId, event });
    await p.h.postEvent({ eventId, teamId: p.h.slack.teamId, event });
    await p.h.settle();

    expect(await p.runsOfProject()).toHaveLength(1);
    const rows = await p.h.rows(eventId);
    expect(rows).toHaveLength(1);
    expect(await p.dispatchesOf(rows[0] ?? { id: "" })).toHaveLength(1);
  });
});

describe("deleting the integration", () => {
  test("succeeds after mentions started runs and Tasks", async () => {
    const p = await setUpMentionPipelineProject();
    await p.publishMentionAutomation(uniqueKey("mentions"), {
      routes: [p.pipelineRoute()],
    });
    await p.publishMentionAutomation(uniqueKey("steps"), {
      routes: [p.stepRoute()],
    });
    const { row } = await p.postMention();
    expect(await p.dispatchesOf(row)).toHaveLength(2);

    await unwrapAsync(
      p.apiClient.api
        .projects({ projectId: p.projectId })
        .integrations({ integrationId: p.integrationId })
        .delete(undefined, { headers: p.headers }),
    );

    expect(await p.integrationRow()).toBeUndefined();
    expect(await p.runsOfProject()).toHaveLength(1);
  });
});
