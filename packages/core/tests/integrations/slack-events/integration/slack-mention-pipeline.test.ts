/**
 * Phase 6 of `docs/plans/slack-mention-pipelines.md`: an `@scarn` mention,
 * posted signed to the events route, runs the project's enabled
 * `slack.mention` automation (decisions 10, 11, 14 and 15).
 */
import { describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { slackThreadPermalink } from "@/common/contracts/started-by";
import { getDb } from "@/lib/db";
import { pipelineGraphs, inboundEventDispatches } from "@/lib/db/schema";
import { uniqueKey } from "tests/pipeline-definitions/automation/integration/automation-runner-test-support";
import { CHANNEL, slackMessagesIn } from "./slack-mention-test-support";
import {
  runIdOf,
  setUpMentionPipelineProject,
  stopHarnessAfterEach,
} from "./slack-mention-pipeline-test-support";

stopHarnessAfterEach();

const kindsOf = (rows: { payloadJson: unknown }[]) =>
  rows.map((row) => (row.payloadJson as { kind: string }).kind);

describe("a Slack mention runs the slack.mention automation", () => {
  test("the first mention starts a run owned by its thread and acks it", async () => {
    const p = await setUpMentionPipelineProject();
    const automationKey = uniqueKey("mentions");
    await p.publishMentionAutomation(automationKey);
    p.h.slack.addUser({ id: "U0ADA", displayName: "Ada" });

    const { event, row } = await p.postMention({
      user: "U0ADA",
      text: "<@U0SCARN> what's failing?",
    });

    expect(row).toMatchObject({
      status: "started",
      reason: null,
      taskId: null,
      alsoMatched: null,
    });
    const runId = runIdOf(row);
    const thread = await p.threadAt(event.ts);
    expect(thread).toMatchObject({
      slackIntegrationId: p.integrationId,
    });
    const run = await p.runOf(runId);
    expect(run).toMatchObject({
      runStatus: "active",
      input: {
        text: "what's failing?",
        threadKey: `slack:${p.h.slack.teamId}:${CHANNEL}:${event.ts}`,
      },
    });
    expect(run.startedAt).not.toBeNull();
    expect(run.startedBy).toMatchObject({
      kind: "integration",
      integrationId: p.integrationId,
      slack: {
        channelId: CHANNEL,
        permalink: slackThreadPermalink({
          teamId: p.h.slack.teamId,
          channelId: CHANNEL,
          threadTs: event.ts,
        }),
      },
    });
    const [stored] = (await p.runsOfProject()).filter(
      (each) => each.id === runId,
    );
    expect(stored).toMatchObject({
      startedBySlackThreadId: thread?.id,
      startedBySlackEventId: row.eventId,
      triggeredByUserId: null,
    });

    const outbox = await slackMessagesIn(p.orderingKey(event.ts));
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({
      dedupeKey: `run_ack:${runId}`,
      projectId: p.projectId,
      payloadJson: {
        kind: "run_ack",
        ref: runId,
        mentionTs: event.ts,
        held: false,
        installationId: p.installationId,
        channelId: CHANNEL,
        threadTs: event.ts,
      },
    });
  });

  test("a second mention while the run is open is held, queued, and starts when the first succeeds", async () => {
    const p = await setUpMentionPipelineProject();
    await p.publishMentionAutomation(uniqueKey("mentions"));
    const first = await p.postMention();
    const second = await p.postMention({
      ts: "1765300001.000100",
      thread_ts: first.event.ts,
    });

    expect(second.row).toMatchObject({ status: "started", reason: "run_held" });
    const [heldDispatch] = await getDb()
      .select()
      .from(inboundEventDispatches)
      .where(eq(inboundEventDispatches.inboundEventId, second.row.id));
    expect(heldDispatch).toMatchObject({
      outcome: "held",
      reason: "run_held",
      ruleKey: "answer",
    });
    const heldId = runIdOf(second.row);
    expect(await p.runOf(heldId)).toMatchObject({
      runStatus: "active",
      startedAt: null,
      visits: [],
    });
    const outbox = await slackMessagesIn(p.orderingKey(first.event.ts));
    expect(outbox.map((each) => each.payloadJson)).toEqual([
      expect.objectContaining({ kind: "run_ack", held: false }),
      expect.objectContaining({
        kind: "run_ack",
        ref: heldId,
        held: true,
        mentionTs: "1765300001.000100",
      }),
    ]);
    expect(await p.threadsOf()).toHaveLength(1);

    await p.succeedRun();

    expect((await p.runOf(runIdOf(first.row))).status).toBe("succeeded");
    const promoted = await p.runOf(heldId);
    expect(promoted.startedAt).not.toBeNull();
    expect(promoted.visits).toHaveLength(1);
  });

  test("a later mention in a thread whose run has ended starts a run with 👀 only", async () => {
    const p = await setUpMentionPipelineProject();
    await p.publishMentionAutomation(uniqueKey("mentions"));
    const first = await p.postMention();
    await p.succeedRun();
    const later = await p.postMention({
      ts: "1765300002.000100",
      thread_ts: first.event.ts,
    });

    expect(later.row).toMatchObject({ status: "started", reason: null });
    expect((await p.runOf(runIdOf(later.row))).input).toMatchObject({
      threadKey: p.orderingKey(first.event.ts),
    });
    const outbox = await slackMessagesIn(p.orderingKey(first.event.ts));
    expect(kindsOf(outbox)).toEqual(["run_ack", "run_reply", "reaction"]);
    expect(outbox[2]?.payloadJson).toMatchObject({
      mentionTs: "1765300002.000100",
    });
  });

  test("an 11th waiting mention in a thread is refused busy", async () => {
    const p = await setUpMentionPipelineProject();
    await p.publishMentionAutomation(uniqueKey("mentions"));
    const first = await p.postMention();
    for (let index = 1; index <= 10; index += 1) {
      const { row } = await p.postMention({
        ts: `1765300100.${String(index).padStart(6, "0")}`,
        thread_ts: first.event.ts,
      });
      expect(row.reason).toBe("run_held");
    }
    const busy = await p.postMention({
      ts: "1765300200.000100",
      thread_ts: first.event.ts,
    });

    expect(busy.row).toMatchObject({
      status: "rejected",
      reason: "thread_busy",
      pipelineRunId: null,
    });
    expect(await p.runsOfProject()).toHaveLength(11);
    const ephemerals = (
      await slackMessagesIn(p.orderingKey(first.event.ts))
    ).filter(
      (each) => (each.payloadJson as { kind: string }).kind === "ephemeral",
    );
    expect(ephemerals.map((each) => each.payloadJson)).toEqual([
      expect.objectContaining({
        reason: "thread_busy",
        user: busy.event.user,
        ref: busy.row.id,
      }),
    ]);
    expect((await p.integrationRow())?.lastError).toBeNull();
  });

  test("with no slack.mention automation the sender gets the not-set-up ephemeral", async () => {
    const p = await setUpMentionPipelineProject();
    const { event, row } = await p.postMention();

    expect(row).toMatchObject({ status: "ignored", reason: "no_rule" });
    expect(await p.runsOfProject()).toEqual([]);
    expect(await p.threadsOf()).toEqual([]);
    const outbox = await slackMessagesIn(p.orderingKey(event.ts));
    expect(outbox.map((each) => each.payloadJson)).toEqual([
      expect.objectContaining({
        kind: "ephemeral",
        reason: "no_rule",
        user: event.user,
      }),
    ]);
  });

  test("a route to skip posts nothing", async () => {
    const p = await setUpMentionPipelineProject();
    await p.publishMentionAutomation(uniqueKey("mentions"), {
      routes: [{ kind: "skip" }],
    });
    const { event, row } = await p.postMention();

    expect(row).toMatchObject({ status: "ignored", reason: "skipped" });
    expect(await p.runsOfProject()).toEqual([]);
    expect(await p.threadsOf()).toEqual([]);
    expect(await slackMessagesIn(p.orderingKey(event.ts))).toEqual([]);
  });

  test("routes on event.thread.channelName", async () => {
    const p = await setUpMentionPipelineProject();
    const key = uniqueKey("mentions");
    const routedTo = async (channelName: string) => {
      await p.publishMentionAutomation(key, {
        routes: [
          {
            ...p.pipelineRoute(),
            when: {
              path: "event.thread.channelName",
              op: "equal",
              value: channelName,
            },
          },
        ],
        otherwise: { kind: "skip" },
      });
    };

    await routedTo("elsewhere");
    expect((await p.postMention()).row.reason).toBe("skipped");

    await routedTo("general");
    const { row } = await p.postMention({ ts: "1765300300.000100" });
    expect(row.status).toBe("started");
    expect(await p.runsOfProject()).toHaveLength(1);
  });

  test("two matching automations start one run and record the other", async () => {
    const p = await setUpMentionPipelineProject();
    const first = `a-${uniqueKey("mentions")}`;
    const second = `b-${uniqueKey("mentions")}`;
    await p.publishMentionAutomation(second);
    await p.publishMentionAutomation(first);

    const { row } = await p.postMention();

    expect(row.status).toBe("started");
    expect(await p.runsOfProject()).toHaveLength(1);
    const [run] = await p.runsOfProject();
    const automations = await p.h.appContext.automationRepo.findByKey(
      p.projectId,
      first,
    );
    expect(run?.startedByAutomationId).toBe(automations?.id ?? "");
    expect(row.alsoMatched).toEqual(["answer"]);
    const other = await p.h.appContext.automationRepo.findByKey(
      p.projectId,
      second,
    );
    const dispatches = await getDb()
      .select()
      .from(inboundEventDispatches)
      .where(eq(inboundEventDispatches.inboundEventId, row.id));
    expect(dispatches).toHaveLength(2);
    expect(
      dispatches.find((dispatch) => dispatch.automationId === automations?.id),
    ).toMatchObject({
      projectId: p.projectId,
      automationId: automations?.id,
      ruleKey: "answer",
      outcome: "started",
    });
    expect(
      dispatches.find((dispatch) => dispatch.automationId === other?.id),
    ).toMatchObject({
      projectId: p.projectId,
      automationId: other?.id,
      ruleKey: "answer",
      outcome: "skipped",
      reason: "not_first_match",
    });
  });

  test("a disabled automation is ignored", async () => {
    const p = await setUpMentionPipelineProject();
    await p.publishMentionAutomation(uniqueKey("mentions"), undefined, {
      enabled: false,
    });
    const { row } = await p.postMention();

    expect(row).toMatchObject({ status: "ignored", reason: "no_rule" });
    expect(await p.runsOfProject()).toEqual([]);
  });

  test("a committed dispatch and its reply survive completion failure and fallback", async () => {
    const p = await setUpMentionPipelineProject();
    await p.publishMentionAutomation(uniqueKey("mentions"));
    const repo = p.h.appContext.inboundEventRepo;
    const finish = repo.finish.bind(repo);
    const outbox = p.h.appContext.outbox;
    const kickAfterCommit = outbox.kickAfterCommit.bind(outbox);
    let kicks = 0;
    outbox.kickAfterCommit = () => {
      kicks += 1;
      kickAfterCommit();
    };
    let failedOnce = false;
    repo.finish = async (...args) => {
      if (!failedOnce && args[1].status === "processed") {
        expect(kicks).toBeGreaterThan(0);
        failedOnce = true;
        throw new Error("completion temporarily unavailable");
      }
      return finish(...args);
    };

    const { row, event } = await p.postMention();
    expect(failedOnce).toBe(true);
    expect(row).toMatchObject({ status: "failed", reason: "error" });
    const runs = await p.runsOfProject();
    expect(runs).toHaveLength(1);
    if (!runs[0]) throw new Error("Expected committed run");
    const dispatches = await getDb()
      .select()
      .from(inboundEventDispatches)
      .where(eq(inboundEventDispatches.inboundEventId, row.id));
    expect(dispatches).toHaveLength(1);
    expect(dispatches[0]).toMatchObject({
      outcome: "started",
      pipelineRunId: runs[0].id,
    });
    expect(await slackMessagesIn(p.orderingKey(event.ts))).toHaveLength(1);
  });

  test("a start that fails refuses the mention, stores nothing and sets the integration's last error", async () => {
    const p = await setUpMentionPipelineProject();
    await p.publishMentionAutomation(uniqueKey("mentions"));
    await getDb()
      .update(pipelineGraphs)
      .set({ currentVersionId: null })
      .where(eq(pipelineGraphs.key, p.pipeline.key));
    const { event, row } = await p.postMention();

    expect(row).toMatchObject({
      status: "rejected",
      reason: "start_failed",
      pipelineRunId: null,
    });
    expect(await p.runsOfProject()).toEqual([]);
    expect(await p.threadsOf()).toEqual([]);
    const outbox = await slackMessagesIn(p.orderingKey(event.ts));
    expect(outbox.map((each) => each.payloadJson)).toEqual([
      expect.objectContaining({
        kind: "ephemeral",
        reason: "start_failed",
        subject: p.pipeline.key,
      }),
    ]);
    expect((await p.integrationRow())?.lastError).not.toBeNull();
  });
});

describe("mentions refused before any automation runs", () => {
  test("a mention in an unmapped channel is refused with an ephemeral", async () => {
    const p = await setUpMentionPipelineProject();
    await p.publishMentionAutomation(uniqueKey("mentions"));
    const event = p.h.mention({ channel: "C0ELSEWHERE" });
    const { eventId } = await p.h.postEvent({
      teamId: p.h.slack.teamId,
      event,
    });
    await p.h.settle();

    const [row] = await p.h.rows(eventId);
    expect(row).toMatchObject({
      status: "ignored",
      reason: "no_matching_project",
    });
    expect(await p.runsOfProject()).toEqual([]);
    const outbox = await slackMessagesIn(
      `slack:${p.h.slack.teamId}:C0ELSEWHERE:${event.ts}`,
    );
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({
      dedupeKey: `ephemeral:${row?.id ?? ""}`,
      projectId: null,
      payloadJson: {
        kind: "ephemeral",
        channelId: "C0ELSEWHERE",
        user: event.user,
        reason: "channel_not_mapped",
        ref: row?.id,
      },
    });
  });

  test("a mention with no request is refused with an ephemeral", async () => {
    const p = await setUpMentionPipelineProject();
    await p.publishMentionAutomation(uniqueKey("mentions"));
    const { event, row } = await p.postMention({ text: "  <@U0SCARN>  " });

    expect(row).toMatchObject({ status: "rejected", reason: "empty_request" });
    expect(await p.runsOfProject()).toEqual([]);
    expect(kindsOf(await slackMessagesIn(p.orderingKey(event.ts)))).toEqual([
      "ephemeral",
    ]);
  });

  test("the same event delivered twice starts one run", async () => {
    const p = await setUpMentionPipelineProject();
    await p.publishMentionAutomation(uniqueKey("mentions"));
    const event = p.h.mention();
    const eventId = p.h.uniqueId("Ev");
    await p.h.postEvent({ eventId, teamId: p.h.slack.teamId, event });
    await p.h.postEvent({ eventId, teamId: p.h.slack.teamId, event });
    await p.h.settle();

    expect(await p.runsOfProject()).toHaveLength(1);
    expect(await p.h.rows(eventId)).toHaveLength(1);
  });
});
