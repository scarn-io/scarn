import { z } from "zod";
import { createStoredReader } from "@scarn/core/lib/db/stored-json";
import type { StoredOutboxPayloadColumns } from "@scarn/core/lib/outbox/outbox-handler";

/**
 * The `slack.message` outbox topic (decision 19 of
 * `docs/plans/slack-integration.md`): one message Scarn posts in a Slack
 * thread. The payload names what to render, never the text; the handler
 * renders and reads the bot token at send time.
 *
 * - `ref` is what the message is about: a Task id (`ack`, `cancelled`), an
 *   agent message id (`answer`), a run id (`failed`) or the inbound event's
 *   id (`reaction`, `ephemeral`).
 * - An `ack` names the mention's `mentionTs`, which gets the 👀 reaction
 *   (null on rows written before it was recorded: no reaction). A
 *   `reaction` is the 👀 alone, for a later mention in the thread.
 * - A `cancelled` names who cancelled (`byUserId`, a Scarn user), or null.
 * - An `ephemeral` also names the `user` it is shown to and the refusal
 *   `reason`, with `subject` naming what the refusal is about (the missing
 *   environment, the full group) when there is one.
 *
 * Versioned: a breaking change adds a version, a converter and a fixture
 * under `tests/integrations/slack-events/fixtures/`.
 */

export const SLACK_MESSAGE_TOPIC = "slack.message";

export const SLACK_MESSAGE_KINDS = [
  "ack",
  "answer",
  "failed",
  "cancelled",
  "reaction",
  "ephemeral",
] as const;
export type SlackMessageKind = (typeof SLACK_MESSAGE_KINDS)[number];

export const SLACK_EPHEMERAL_REASONS = [
  "channel_not_mapped",
  "empty_request",
  "environment_invalid",
  "chat_config_invalid",
  "concurrency_group_full",
] as const;
export type SlackEphemeralReason = (typeof SLACK_EPHEMERAL_REASONS)[number];

type SlackMessageTarget = {
  installationId: string;
  channelId: string;
  threadTs: string;
  ref: string;
};

export type SlackMessagePayload =
  | (SlackMessageTarget & { kind: "ack"; mentionTs: string | null })
  | (SlackMessageTarget & { kind: "answer" | "failed" })
  | (SlackMessageTarget & { kind: "cancelled"; byUserId: string | null })
  | (SlackMessageTarget & { kind: "reaction"; mentionTs: string })
  | (SlackMessageTarget & {
      kind: "ephemeral";
      user: string;
      reason: SlackEphemeralReason;
      subject: string | null;
    });

const target = {
  installationId: z.string().min(1),
  channelId: z.string().min(1),
  threadTs: z.string().min(1),
  ref: z.string().min(1),
};

const nullableString = z
  .string()
  .min(1)
  .nullish()
  .transform((value) => value ?? null);

const storedSlackMessagePayloadV1Schema = z.discriminatedUnion("kind", [
  z.object({ ...target, kind: z.literal("ack"), mentionTs: nullableString }),
  z.object({ ...target, kind: z.enum(["answer", "failed"]) }),
  z.object({
    ...target,
    kind: z.literal("cancelled"),
    byUserId: nullableString,
  }),
  z.object({
    ...target,
    kind: z.literal("reaction"),
    mentionTs: z.string().min(1),
  }),
  z.object({
    ...target,
    kind: z.literal("ephemeral"),
    user: z.string().min(1),
    reason: z.enum(SLACK_EPHEMERAL_REASONS),
    subject: z
      .string()
      .nullish()
      .transform((value) => value ?? null),
  }),
]);

export const CURRENT_SLACK_MESSAGE_PAYLOAD_SCHEMA_VERSION = 1;

/** Reads a `slack.message` row's `payload_json` at `schemaVersion`. */
export const readStoredSlackMessagePayload = createStoredReader<
  StoredOutboxPayloadColumns,
  SlackMessagePayload,
  1
>({
  current: CURRENT_SLACK_MESSAGE_PAYLOAD_SCHEMA_VERSION,
  byVersion: {
    1: (columns) =>
      storedSlackMessagePayloadV1Schema.safeParse(columns.payloadJson),
  },
});

/** `<kind>:<ref>`, so a re-run of the enqueuing transaction can't post twice. */
export const slackMessageDedupeKey = (payload: SlackMessagePayload): string =>
  `${payload.kind}:${payload.ref}`;

/** One thread's messages post in the order they were enqueued. */
export const slackMessageOrderingKey = (input: {
  teamId: string;
  channelId: string;
  threadTs: string;
}): string => `slack:${input.teamId}:${input.channelId}:${input.threadTs}`;
