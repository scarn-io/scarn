/**
 * `ld-slack-request`'s Slack steps: code steps that call Slack's hosted MCP
 * server (`slack` from `@scarn/sdk/connectors`) through `context.connectors`, as
 * the project's Slack MCP connection, so posts show as the connected user,
 * not the Scarn bot. A project without that connection fails these steps.
 *
 * Slack's tool catalog isn't pulled (its server needs a sign-in to list
 * tools), so they use the untyped `call`. The tool names and arguments are
 * Slack's `slack_add_reaction` and `slack_send_message` as its server lists
 * them today; nothing checks them at build time.
 *
 * Posting is its own small step, so a retried post redoes nothing else; a
 * retried post may post twice.
 */
import { slack } from "@scarn/sdk/connectors";
import {
  defineCodeStep,
  Runtime,
  type CodeStepContext,
} from "@scarn/sdk/steps";
import { z } from "zod";

const environment = { runtime: Runtime.managed.bun1() };
const connectors = { slack };

export async function ackMentionFn(
  { channelId, ts }: { channelId: string; ts: string },
  { connectors }: CodeStepContext<typeof connectors>,
) {
  await connectors.slack.call("slack_add_reaction", {
    channel_id: channelId,
    message_ts: ts,
    emoji: "eyes",
  });
  return {};
}

/** Reacts 👀 on the mention. */
export const ackMention = defineCodeStep({
  key: "slack-ack-mention",
  name: "Ack the mention",
  environment,
  connectors,
  inputSchema: z.object({ channelId: z.string(), ts: z.string() }),
  resultSchema: z.object({}),
  fn: ackMentionFn,
});

export async function postInThreadFn(
  {
    channelId,
    threadTs,
    text,
  }: { channelId: string; threadTs: string; text: string },
  { connectors }: CodeStepContext<typeof connectors>,
) {
  await connectors.slack.call("slack_send_message", {
    channel_id: channelId,
    thread_ts: threadTs,
    message: text,
  });
  return {};
}

/** Posts `text` as a reply in the thread. */
export const postInThread = defineCodeStep({
  key: "slack-post-in-thread",
  name: "Post in the thread",
  environment,
  connectors,
  inputSchema: z.object({
    channelId: z.string(),
    threadTs: z.string(),
    text: z.string(),
  }),
  resultSchema: z.object({}),
  fn: postInThreadFn,
});
