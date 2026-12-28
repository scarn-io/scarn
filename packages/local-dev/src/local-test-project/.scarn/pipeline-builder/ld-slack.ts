/**
 * Slack mentions: the `ld-slack` project automation's `answer-mentions` rule
 * starts `ld-slack-request` for each `@scarn` mention in a channel the bot
 * is in, in any workspace a Slack integration links to the project. Like
 * every `integrations.slack.mention` rule, it fires alongside any other
 * rule that matches the mention.
 *
 * Its `thread` key (`slack:<channel>:<thread ts>`) is both the runs'
 * conversation, so a follow-up mention in the thread resumes the steps'
 * sessions, and its `concurrency.key`, so each thread has one run at a time
 * with up to 10 more mentions held behind it; a mention past that is
 * recorded as `skipped: concurrency_full` in the project's deliveries.
 * Scarn posts nothing itself: the pipeline acks and answers through Slack
 * MCP steps.
 */
import {
  concat,
  defineAutomation,
  onEvent,
  type EventContext,
} from "@scarn/sdk/automations";
import ldSlackRequest from "./ld-slack-request";

const thread = (r: EventContext<"integrations.slack.mention">) =>
  concat("slack:", r.event.slack.channelId, ":", r.event.slack.threadTs);

export default defineAutomation({
  key: "ld-slack",
  title: "Local dev: answer Slack mentions",
  scope: "project",
  rules: [
    onEvent({
      key: "answer-mentions",
      event: "integrations.slack.mention",
      conversation: thread,
      concurrency: { max: 1, waiting: 10, key: thread },
      to: (r) =>
        ldSlackRequest({
          request: r.event.slack.text,
          channelId: r.event.slack.channelId,
          ts: r.event.slack.ts,
          threadTs: r.event.slack.threadTs,
        }),
    }),
  ],
});
