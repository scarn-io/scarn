/**
 * Phase 7 of `docs/plans/slack-integration.md`: what each `slack.message`
 * posts to `FakeSlack`. Mentions enqueue their ack for real; answers,
 * failures and cancels are enqueued directly until their call sites exist.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import type { UuidV7 } from "@/common/contracts/uuid-v7";
import { slackMessageOrderingKey } from "@/integrations/slack-events/contracts/slack-message-payload-stored";
import { SLACK_ANSWER_CUT_SUFFIX } from "@/integrations/slack-events/domain/slack-message-blocks";
import { getDb } from "@/lib/db";
import { taskRuns } from "@/lib/db/schema";
import type { SlackEventsHarness } from "./slack-events-test-support";
import {
  agentMessage,
  drain,
  enqueue,
  idsIn,
  postedIn,
  row,
  startThread,
  threadRow,
  uniqueTs,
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

describe("the slack.message replies", () => {
  test("the ack reacts 👀 on the mention, posts On it with a link to the Task once, and stores its ts", async () => {
    const project = await setUp();
    const thread = await startThread(project);
    const ids = await idsIn(thread.orderingKey);
    await drain(project, ids);
    await drain(project, ids);

    expect(project.h.slack.reactions).toEqual([
      { channel: CHANNEL, timestamp: thread.ts, name: "eyes" },
    ]);
    const posted = postedIn(project, thread.ts);
    expect(posted).toHaveLength(1);
    expect(posted[0]?.text).toStartWith("On it");
    expect(JSON.stringify(posted[0]?.blocks)).toContain(
      `/runs/tasks/${thread.task.id}|View task>`,
    );
    expect(
      project.h.slack.callsTo("chat.postMessage")[0]?.params,
    ).toMatchObject({ unfurl_links: "false", thread_ts: thread.ts });
    expect((await threadRow(project, thread.ts))?.ackTs).toBe(posted[0]?.ts);
    expect((await row(ids[0] as UuidV7))?.status).toBe("sent");
  });

  test("an ack whose reaction is already there still posts", async () => {
    const project = await setUp();
    project.h.slack.failNext("reactions.add", {
      kind: "slack_error",
      error: "already_reacted",
    });
    const thread = await startThread(project);
    await drain(project, await idsIn(thread.orderingKey));
    expect(postedIn(project, thread.ts)).toHaveLength(1);
  });

  test("a reaction-only message reacts 👀 on a later mention and posts nothing", async () => {
    const project = await setUp();
    const thread = await startThread(project);
    await drain(project, await idsIn(thread.orderingKey));
    const later = "1765399999.000200";
    const id = await enqueue(project, thread, {
      kind: "reaction",
      ref: crypto.randomUUID(),
      mentionTs: later,
    });
    await drain(project, [id]);

    expect(project.h.slack.reactions.map((each) => each.timestamp)).toEqual([
      thread.ts,
      later,
    ]);
    expect(postedIn(project, thread.ts)).toHaveLength(1);
    expect((await row(id))?.status).toBe("sent");
  });

  test("an answer is the agent's text, escaped, with the pushed branch and View run, without ✅", async () => {
    const project = await setUp();
    const thread = await startThread(project);
    const messageId = await agentMessage(
      project,
      thread,
      "Pushed <script>x</script> <!channel> & done.",
      "scarn/fix-checkout",
    );
    const answerId = await enqueue(project, thread, {
      kind: "answer",
      ref: messageId,
    });
    await drain(project, [...(await idsIn(thread.orderingKey)), answerId]);

    const answer = postedIn(project, thread.ts)[1];
    const blocks = JSON.stringify(answer?.blocks);
    expect(blocks).toContain(
      "Pushed &lt;script&gt;x&lt;/script&gt; &lt;!channel&gt; &amp; done.",
    );
    expect(blocks).not.toContain("<!channel>");
    expect(blocks).toContain("scarn/fix-checkout");
    expect(blocks).toContain("|View run>");
    expect(blocks).not.toContain("✅");
  });

  test("a long answer is cut and the fallback stays under 4,000 characters", async () => {
    const project = await setUp();
    const thread = await startThread(project);
    const paragraph = "word ".repeat(150).trim();
    const messageId = await agentMessage(
      project,
      thread,
      Array.from({ length: 12 }, () => paragraph).join("\n\n"),
    );
    const answerId = await enqueue(project, thread, {
      kind: "answer",
      ref: messageId,
    });
    await drain(project, [...(await idsIn(thread.orderingKey)), answerId]);

    const answer = postedIn(project, thread.ts)[1];
    expect(answer?.text.length).toBeLessThanOrEqual(4000);
    expect(JSON.stringify(answer?.blocks)).toContain(SLACK_ANSWER_CUT_SUFFIX);
  });

  test("a failure says what failed in plain words, with View run and Retry", async () => {
    const project = await setUp();
    const thread = await startThread(project);
    await getDb()
      .update(taskRuns)
      .set({
        status: "failed",
        errorJson: { name: "Error", message: "secret stack at /home/x" },
      })
      .where(eq(taskRuns.id, thread.run.id));
    const failedId = await enqueue(project, thread, {
      kind: "failed",
      ref: thread.run.id,
    });
    await drain(project, [...(await idsIn(thread.orderingKey)), failedId]);

    const failed = postedIn(project, thread.ts)[1];
    expect(failed?.text).toStartWith("❌ The run failed.");
    const blocks = JSON.stringify(failed?.blocks);
    expect(blocks).not.toContain("secret");
    expect(blocks).toContain("|View run>");
    expect(blocks).toContain("|Retry>");
  });

  test("a cancel names who cancelled", async () => {
    const project = await setUp();
    const thread = await startThread(project);
    const cancelledId = await enqueue(project, thread, {
      kind: "cancelled",
      ref: thread.task.id,
      byUserId: project.ownerId,
    });
    await drain(project, [...(await idsIn(thread.orderingKey)), cancelledId]);
    expect(postedIn(project, thread.ts)[1]?.text).toMatch(
      /^Cancelled by user-/u,
    );
  });

  test("an ephemeral refusal posts to its sender only", async () => {
    const project = await setUp();
    const { h } = project;
    const ts = uniqueTs();
    h.slack.addChannel({
      id: CHANNEL,
      name: "general",
      members: ["U0SCARN", "U0ADA"],
    });
    await h.postEvent({
      teamId: h.slack.teamId,
      event: h.mention({ ts, user: "U0ADA", text: "<@U0SCARN>" }),
    });
    await h.settle();
    const orderingKey = slackMessageOrderingKey({
      teamId: h.slack.teamId,
      channelId: CHANNEL,
      threadTs: ts,
    });
    await drain(project, await idsIn(orderingKey));
    expect(
      h.slack.messages.filter((each) => each.threadTs === ts),
    ).toMatchObject([
      { ephemeralUser: "U0ADA", text: "Tell me what to do after @scarn" },
    ]);
  });
});
