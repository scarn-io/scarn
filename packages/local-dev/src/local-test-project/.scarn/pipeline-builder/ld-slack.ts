/**
 * Slack mentions: the `ld-slack` project automation's `answer-mentions` rule
 * starts `ld-slack-request` for each `@scarn` mention in a channel the
 * project's Slack integration listens in, with the mention's text and the
 * thread's key. The run's `reply` posts in the thread.
 */
import { defineAutomation, onEvent } from "@scarn/sdk/automations";
import ldSlackRequest from "./ld-slack-request";

export default defineAutomation({
  key: "ld-slack",
  title: "Local dev: answer Slack mentions",
  scope: "project",
  rules: [
    onEvent({
      key: "answer-mentions",
      event: "integrations.slack.mention",
      to: (r) =>
        ldSlackRequest({ request: r.mention.text, threadKey: r.thread.key }),
    }),
  ],
});
