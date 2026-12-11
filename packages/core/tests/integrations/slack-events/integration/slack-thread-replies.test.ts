/**
 * Phase 7 of `docs/plans/slack-mention-pipelines.md`: a run started from a
 * Slack mention tells its thread how it ended, through the run-ended port
 * (decisions 13 and 14): its `reply`, its failure or who cancelled it, once
 * per completion.
 */
import { describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { outboxMessages } from "@/lib/db/schema";
import {
  SLACK_ANSWER_CUT_SUFFIX,
  SLACK_FALLBACK_TEXT_MAX_LENGTH,
  SLACK_SECTION_TEXT_MAX_LENGTH,
} from "@/integrations/slack-events/domain/slack-message-blocks";
import { detectRunCompletion } from "@/pipeline-executions/pipeline-run/domain/run-completion";
import { PipelineRunEntity } from "@/pipeline-executions/pipeline-run/domain/pipeline-run-entity";
import { uniqueKey } from "tests/pipeline-definitions/automation/integration/automation-runner-test-support";
import {
  drain,
  idsIn,
  payloadsIn,
  postedIn,
  startThread,
  type Thread,
} from "./slack-message-outbox-test-support";
import {
  setUpMentionPipelineProject,
  stopHarnessAfterEach,
  type MentionPipelineProject,
} from "./slack-mention-pipeline-test-support";

stopHarnessAfterEach();

const sendAll = async (project: MentionPipelineProject, thread: Thread) =>
  await drain(project, await idsIn(thread.orderingKey));

const kindsIn = async (thread: Thread) =>
  (await payloadsIn(thread.orderingKey)).map((each) => each.kind);

const loadRun = async (project: MentionPipelineProject, thread: Thread) => {
  const run = await project.h.appContext.pipelineRunRepo.load(thread.runId);
  if (!run) throw new Error(`Expected run ${thread.runId}`);
  return run;
};

/** A thread whose mention runs a pipeline that replies with `reply` (none when null). */
const startThreadReplying = async (
  project: MentionPipelineProject,
  reply: string | null,
) => {
  const pipeline = await project.createPipeline(project.mentionInput, reply);
  const key = uniqueKey("mentions");
  await project.publishMentionAutomation(key, {
    routes: [project.pipelineRoute(pipeline.key)],
  });
  return await startThread({
    ...project,
    publishMentionAutomation: () => Promise.resolve(),
  });
};

describe("a Slack thread hears how its run ended", () => {
  test("a succeeded run posts its reply with View run, once, even when its ending is told again", async () => {
    const project = await setUpMentionPipelineProject();
    const thread = await startThread(project);
    await project.succeedRun();

    const run = await loadRun(project, thread);
    const completion = detectRunCompletion(
      PipelineRunEntity.rehydrate({ ...run.toJSON(), status: "active" }),
      run,
    );
    if (!completion) throw new Error("Expected the run to have completed");
    await getDb().transaction((tx) =>
      project.h.appContext.pipelineRunEnded.ended(run, completion, tx),
    );
    await sendAll(project, thread);
    await sendAll(project, thread);

    expect(await kindsIn(thread)).toEqual(["run_ack", "run_reply"]);
    const posted = postedIn(project, thread.ts);
    expect(posted).toHaveLength(2);
    expect(posted[1]?.text).toStartWith("Done.");
    expect(JSON.stringify(posted[1]?.blocks)).toContain(
      `/runs/${thread.runId}|View run>`,
    );
  });

  test("a reopened run that ends again posts again", async () => {
    const project = await setUpMentionPipelineProject();
    const thread = await startThread(project);
    await project.succeedRun();
    await sendAll(project, thread);

    project.h.clock.offsetMs += 1_000;
    await project.rerunStep(thread.runId);
    await project.succeedRun();
    await sendAll(project, thread);

    const payloads = await payloadsIn(thread.orderingKey);
    expect(payloads.map((each) => each.kind)).toEqual([
      "run_ack",
      "run_reply",
      "run_reply",
    ]);
    const [first, second] = payloads
      .filter((each) => each.kind === "run_reply")
      .map((each) => ("completedAt" in each ? each.completedAt : null));
    expect(first).not.toBe(second);
    expect(
      postedIn(project, thread.ts).map((each) => each.text.split("\n")[0]),
    ).toEqual(["On it", "Done.", "Done."]);
  });

  test("a failed run posts ❌ and its error class with View run, never the message", async () => {
    const project = await setUpMentionPipelineProject();
    const thread = await startThread(project);
    await project.completeStep("failed", {
      name: "Error",
      message: "secret stack at /home/x",
    });
    expect((await loadRun(project, thread)).status).toBe("failed");
    await sendAll(project, thread);

    expect(await kindsIn(thread)).toEqual(["run_ack", "run_failed"]);
    const failed = postedIn(project, thread.ts)[1];
    expect(failed?.text).toStartWith("❌ The run failed: `Error`");
    const blocks = JSON.stringify(failed?.blocks);
    expect(blocks).not.toContain("secret");
    expect(blocks).toContain(`/runs/${thread.runId}|View run>`);
  });

  test("a cancelled run names who cancelled it", async () => {
    const project = await setUpMentionPipelineProject();
    const thread = await startThread(project);
    await project.cancelRun(thread.runId);
    await sendAll(project, thread);

    expect(await kindsIn(thread)).toEqual(["run_ack", "run_cancelled"]);
    const cancelled = postedIn(project, thread.ts)[1];
    expect(cancelled?.text).toMatch(/^Cancelled by user-/u);
    expect(JSON.stringify(cancelled?.blocks)).toContain("|View run>");
  });

  test("a succeeded run with no reply posts the failure", async () => {
    const project = await setUpMentionPipelineProject();
    const thread = await startThreadReplying(project, null);
    await project.succeedRun();
    expect((await loadRun(project, thread)).status).toBe("succeeded");
    await sendAll(project, thread);

    expect(await payloadsIn(thread.orderingKey)).toMatchObject([
      { kind: "run_ack" },
      { kind: "run_failed", noReply: true },
    ]);
    expect(postedIn(project, thread.ts)[1]?.text).toStartWith(
      "❌ The pipeline returned no reply.",
    );
  });

  test("a long reply is cut at Slack's limits", async () => {
    const project = await setUpMentionPipelineProject();
    const paragraph = "word ".repeat(150).trim();
    const thread = await startThreadReplying(
      project,
      Array.from({ length: 12 }, () => paragraph).join("\n\n"),
    );
    await project.succeedRun();
    await sendAll(project, thread);

    const reply = postedIn(project, thread.ts)[1];
    expect(reply?.text.length).toBeLessThanOrEqual(
      SLACK_FALLBACK_TEXT_MAX_LENGTH,
    );
    const [section] = (reply?.blocks ?? []) as {
      type: string;
      text?: { text: string };
    }[];
    expect(section?.text?.text.length).toBeLessThanOrEqual(
      SLACK_SECTION_TEXT_MAX_LENGTH,
    );
    expect(section?.text?.text).toEndWith(SLACK_ANSWER_CUT_SUFFIX);
  });

  test("a run without a Slack thread enqueues nothing", async () => {
    const project = await setUpMentionPipelineProject();
    const thread = await startThread(project);
    await project.succeedRun();
    const before = await idsIn(thread.orderingKey);

    const ended = await loadRun(project, thread);
    const run = PipelineRunEntity.rehydrate({
      ...ended.toJSON(),
      startedBySlackThreadId: null,
      completedAt: new Date(Date.now() + 60_000),
    });
    const completion = detectRunCompletion(
      PipelineRunEntity.rehydrate({ ...run.toJSON(), status: "active" }),
      run,
    );
    if (!completion) throw new Error("Expected the run to have completed");
    await getDb().transaction((tx) =>
      project.h.appContext.pipelineRunEnded.ended(run, completion, tx),
    );

    expect(await idsIn(thread.orderingKey)).toEqual(before);
    const ofProject = await getDb()
      .select()
      .from(outboxMessages)
      .where(eq(outboxMessages.projectId, project.projectId));
    expect(ofProject).toHaveLength(before.length);
  });
});
