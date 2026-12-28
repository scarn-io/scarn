/**
 * Phase 3 of `docs/plans/slack-mentions-as-integration-events.md`
 * (decision 5, ADR 0042): a run a Slack mention started is a plain
 * automation run. Its end posts nothing to Slack; a pipeline that wants to
 * answer does so from its own Slack MCP step.
 */
import { describe, expect, test } from "bun:test";
import { and, eq, like } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { outboxMessages } from "@/lib/db/schema";
import { uniqueKey } from "tests/pipeline-definitions/automation/integration/automation-runner-test-support";
import {
  runIdOf,
  setUpMentionPipelineProject,
  stopHarnessAfterEach,
  type MentionPipelineProject,
} from "./slack-mention-pipeline-test-support";

stopHarnessAfterEach();

const slackOutboxMessagesOf = (p: MentionPipelineProject) =>
  getDb()
    .select()
    .from(outboxMessages)
    .where(
      and(
        eq(outboxMessages.projectId, p.projectId),
        like(outboxMessages.topic, "slack%"),
      ),
    );

const botTokenCallsOf = (p: MentionPipelineProject) =>
  p.h.slack.calls.filter((call) => call.authorization === "bearer");

const startMentionRun = async (p: MentionPipelineProject) => {
  await p.publishMentionAutomation(uniqueKey("mentions"));
  const { row } = await p.postMention();
  return runIdOf(row);
};

describe("nothing is enqueued to Slack by a run's end", () => {
  test("a mention-started run that succeeds with a reply", async () => {
    const p = await setUpMentionPipelineProject();
    const runId = await startMentionRun(p);

    await p.succeedRun();

    expect((await p.runOf(runId)).runStatus).toBe("succeeded");
    expect(await slackOutboxMessagesOf(p)).toEqual([]);
    expect(botTokenCallsOf(p)).toEqual([]);
  });

  test("a mention-started run that fails", async () => {
    const p = await setUpMentionPipelineProject();
    const runId = await startMentionRun(p);

    await p.completeStep("failed", { name: "StepFailed", message: "boom" });

    expect((await p.runOf(runId)).runStatus).toBe("failed");
    expect(await slackOutboxMessagesOf(p)).toEqual([]);
    expect(botTokenCallsOf(p)).toEqual([]);
  });

  test("a mention-started run that is cancelled", async () => {
    const p = await setUpMentionPipelineProject();
    const runId = await startMentionRun(p);

    await p.cancelRun(runId);

    expect((await p.runOf(runId)).runStatus).toBe("cancelled");
    expect(await slackOutboxMessagesOf(p)).toEqual([]);
  });
});
