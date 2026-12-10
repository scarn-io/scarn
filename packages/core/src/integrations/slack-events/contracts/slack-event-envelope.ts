import { z } from "zod";
import type { SlackEventPayload } from "../domain/slack-inbound-event";

const optionalString = z
  .string()
  .nullish()
  .transform((value) => value ?? null);

/**
 * The fields of a Slack event we keep. Slack sends many more; they are
 * stripped. `tokens_revoked` carries its bot user ids under `tokens.bot`.
 */
const slackEventSchema = z
  .object({
    type: z.string().min(1),
    channel: optionalString,
    ts: optionalString,
    thread_ts: optionalString,
    text: optionalString,
    user: optionalString,
    bot_id: optionalString,
    event_ts: optionalString,
    tokens: z.object({ bot: z.array(z.string()).nullish() }).nullish(),
  })
  .transform((event): SlackEventPayload => ({
    type: event.type,
    channel: event.channel,
    ts: event.ts,
    threadTs: event.thread_ts,
    text: event.text,
    user: event.user,
    botId: event.bot_id,
    eventTs: event.event_ts,
    revokedBotUserIds: event.tokens?.bot ?? null,
  }));

/**
 * The bodies Slack POSTs to the Events API request URL that we act on: the
 * one-time URL handshake and an event callback. Anything else is answered
 * 200 and dropped.
 */
export const slackEventEnvelopeSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("url_verification"),
    challenge: z.string(),
  }),
  z.object({
    type: z.literal("event_callback"),
    team_id: z.string().min(1),
    event_id: z.string().min(1),
    event: slackEventSchema,
  }),
]);

export type SlackEventEnvelope = z.infer<typeof slackEventEnvelopeSchema>;

const envelopeTypeSchema = z.object({ type: z.string() });

export type ParsedSlackEventBody =
  | { kind: "envelope"; envelope: SlackEventEnvelope }
  | { kind: "unsupported"; type: string | null }
  | { kind: "invalid" };

/** Parses a verified request body. */
export const parseSlackEventBody = (rawBody: string): ParsedSlackEventBody => {
  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    return { kind: "invalid" };
  }
  const parsed = slackEventEnvelopeSchema.safeParse(json);
  if (parsed.success) {
    return { kind: "envelope", envelope: parsed.data };
  }
  const typed = envelopeTypeSchema.safeParse(json);
  if (!typed.success) {
    return { kind: "invalid" };
  }
  return typed.data.type === "url_verification" ||
    typed.data.type === "event_callback"
    ? { kind: "invalid" }
    : { kind: "unsupported", type: typed.data.type };
};
