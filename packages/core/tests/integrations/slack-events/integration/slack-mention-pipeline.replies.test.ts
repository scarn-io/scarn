/**
 * Phase 6 of `docs/plans/slack-mention-pipelines.md`: what a mention that
 * runs a pipeline posts to `FakeSlack` (decision 14).
 */
import { describe, expect, test } from "bun:test";
import { uniqueKey } from "tests/pipeline-definitions/automation/integration/automation-runner-test-support";
import {
  drain,
  idsIn,
  postedIn,
  threadRow,
} from "./slack-message-outbox-test-support";
import { CHANNEL } from "./slack-mention-test-support";
import {
  runIdOf,
  setUpMentionPipelineProject,
  stopHarnessAfterEach,
} from "./slack-mention-pipeline-test-support";

stopHarnessAfterEach();

describe("the run ack", () => {
  test("the first run reacts 👀, posts On it with a link to the run, and stores its ts; a held one says it's queued", async () => {
    const p = await setUpMentionPipelineProject();
    await p.publishMentionAutomation(uniqueKey("mentions"));
    const first = await p.postMention();
    const held = await p.postMention({
      ts: "1765300001.000100",
      thread_ts: first.event.ts,
    });
    const ids = await idsIn(p.orderingKey(first.event.ts));
    await drain(p, ids);

    expect(p.h.slack.reactions).toEqual([
      { channel: CHANNEL, timestamp: first.event.ts, name: "eyes" },
      { channel: CHANNEL, timestamp: held.event.ts, name: "eyes" },
    ]);
    const posted = postedIn(p, first.event.ts);
    expect(posted).toHaveLength(2);
    expect(posted[0]?.text).toStartWith("On it");
    expect(posted[1]?.text).toStartWith("Queued behind the previous request");
    expect(JSON.stringify(posted[0]?.blocks)).toContain(
      `/runs/${runIdOf(first.row)}|View run>`,
    );
    expect(JSON.stringify(posted[1]?.blocks)).toContain(
      `/runs/${runIdOf(held.row)}|View run>`,
    );
    expect((await threadRow(p, first.event.ts))?.ackTs).toBe(posted[0]?.ts);
  });
});
