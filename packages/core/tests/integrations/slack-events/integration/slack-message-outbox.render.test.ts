/**
 * Phase 7 of `docs/plans/slack-integration.md`, ported to runs by Phase 7
 * of `docs/plans/slack-mention-pipelines.md`: what each `slack.message`
 * posts to `FakeSlack`. Threads are started by a mention that runs a
 * pipeline (`startThread`); the run's end enqueues its reply.
 */
import { describe, expect, test } from "bun:test";
import type { UuidV7 } from "@/common/contracts/uuid-v7";
import { slackMessageOrderingKey } from "@/integrations/slack-events/contracts/slack-message-payload-stored";
import {
  drain,
  enqueueReaction,
  idsIn,
  postedIn,
  row,
  startThread,
  threadRow,
  uniqueTs,
} from "./slack-message-outbox-test-support";
import { CHANNEL } from "./slack-mention-test-support";
import {
  setUpMentionPipelineProject,
  stopHarnessAfterEach,
} from "./slack-mention-pipeline-test-support";

stopHarnessAfterEach();

const setUp = setUpMentionPipelineProject;

describe("the slack.message replies", () => {
  test("the ack reacts 👀 on the mention, posts On it with a link to the run once, and stores its ts", async () => {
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
      `/runs/${thread.runId}|View run>`,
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
    const id = await enqueueReaction(project, thread, later);
    await drain(project, [id]);

    expect(project.h.slack.reactions.map((each) => each.timestamp)).toEqual([
      thread.ts,
      later,
    ]);
    expect(postedIn(project, thread.ts)).toHaveLength(1);
    expect((await row(id))?.status).toBe("sent");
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
