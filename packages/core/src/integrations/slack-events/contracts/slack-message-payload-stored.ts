import { z } from "zod";
import { createStoredReader } from "@scarn/core/lib/db/stored-json";
import type { StoredOutboxPayloadColumns } from "@scarn/core/lib/outbox/outbox-handler";

/**
 * The `slack.message` outbox topic (decision 19 of
 * `docs/plans/slack-integration.md`): one message Scarn posts in a Slack
 * thread. The payload names what to render, never the text; the handler
 * renders and reads the bot token at send time.
 *
 * - `ref` is what the message is about: a pipeline run id (`run_ack`,
 *   `run_reply`, `run_failed`, `run_cancelled`) or the inbound event's id
 *   (`reaction`, `ephemeral`).
 * - A `run_ack` acks the first run a mention starts in a thread: 👀 on its
 *   `mentionTs`, "On it" (or "Queued…" when `held`) and **View run**. A
 *   `reaction` is the 👀 alone, for a later mention in the thread.
 * - `run_reply`, `run_failed` and `run_cancelled` tell the thread how the
 *   run ended (decision 13 of `docs/plans/slack-mention-pipelines.md`).
 *   `completedAt` is the completion they report, so a reopened run that
 *   ends again posts once more. A `run_failed` with `noReply` is a run that
 *   succeeded without the `reply` output.
 * - An `ephemeral` also names the `user` it is shown to and the refusal
 *   `reason`, with `subject` naming what the refusal is about (the
 *   automation that couldn't start) when there is one.
 *
 * Versioned: a breaking change adds a version, a converter and a fixture
 * under `tests/integrations/slack-events/fixtures/`. Preprod exception
 * (decision 17 of `docs/plans/slack-mention-pipelines.md`): v1 dropped the
 * chat kinds (`ack`, `answer`, `failed`, `cancelled`) and their refusal
 * reasons in place, after the migration deleted every pending row; v1 rows
 * of those kinds no longer read.
 */

export const SLACK_MESSAGE_TOPIC = "slack.message";

export const SLACK_MESSAGE_KINDS = [
  "reaction",
  "ephemeral",
  "run_ack",
  "run_reply",
  "run_failed",
  "run_cancelled",
] as const;
export type SlackMessageKind = (typeof SLACK_MESSAGE_KINDS)[number];

export const SLACK_EPHEMERAL_REASONS = [
  "channel_not_mapped",
  "empty_request",
  "no_rule",
  "start_failed",
  "thread_busy",
] as const;
export type SlackEphemeralReason = (typeof SLACK_EPHEMERAL_REASONS)[number];

type SlackMessageTarget = {
  installationId: string;
  channelId: string;
  threadTs: string;
  ref: string;
};

export type SlackMessagePayload =
  | (SlackMessageTarget & {
      kind: "run_reply" | "run_cancelled";
      completedAt: string;
    })
  | (SlackMessageTarget & {
      kind: "run_failed";
      completedAt: string;
      noReply: boolean;
    })
  | (SlackMessageTarget & { kind: "reaction"; mentionTs: string })
  | (SlackMessageTarget & {
      kind: "run_ack";
      mentionTs: string | null;
      held: boolean;
    })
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
  z.object({
    ...target,
    kind: z.enum(["run_reply", "run_cancelled"]),
    completedAt: z.iso.datetime({ offset: true }),
  }),
  z.object({
    ...target,
    kind: z.literal("run_failed"),
    completedAt: z.iso.datetime({ offset: true }),
    noReply: z.boolean(),
  }),
  z.object({
    ...target,
    kind: z.literal("reaction"),
    mentionTs: z.string().min(1),
  }),
  z.object({
    ...target,
    kind: z.literal("run_ack"),
    mentionTs: nullableString,
    held: z.boolean(),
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

/**
 * `<kind>:<ref>`, so a re-run of the enqueuing transaction can't post twice;
 * a run's end adds `:<completedAt>`, so each completion of a reopened run
 * posts once.
 */
export const slackMessageDedupeKey = (payload: SlackMessagePayload): string =>
  "completedAt" in payload
    ? `${payload.kind}:${payload.ref}:${payload.completedAt}`
    : `${payload.kind}:${payload.ref}`;

/** One thread's messages post in the order they were enqueued. */
export const slackMessageOrderingKey = (input: {
  teamId: string;
  channelId: string;
  threadTs: string;
}): string => `slack:${input.teamId}:${input.channelId}:${input.threadTs}`;
