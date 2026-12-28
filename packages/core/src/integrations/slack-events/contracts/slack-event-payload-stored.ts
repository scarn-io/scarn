import { z } from "zod";
import { createStoredReader } from "@scarn/core/lib/db/stored-json";
import type { SlackEventPayload } from "../domain/slack-inbound-event";

/**
 * Read-side schemas for Slack's `inbound_events.payload_json`, one per
 * `schema_version`. The column holds the fields processing reads, in our
 * own camelCase shape, and (v2, optional) the verified event as Slack sent
 * it under `raw`, which mention rules read as `event.payload`. Rows are
 * kept for 30 days.
 *
 * Structural only; unknown keys are stripped. A breaking change adds a new
 * version, a stored schema, a `vN → vN+1` converter and a fixture under
 * `tests/integrations/slack-events/fixtures/`. See
 * `docs/persistence/json-columns.md`.
 * The compatibility repo updates the v2 `senderName` key with jsonb_set;
 * the run-history reader reads that key with `payload_json ->> 'senderName'`.
 */

const nullableString = z
  .string()
  .nullish()
  .transform((value) => value ?? null);

const storedSlackEventPayloadV1Schema = z.object({
  type: z.string(),
  channel: nullableString,
  ts: nullableString,
  threadTs: nullableString,
  text: nullableString,
  user: nullableString,
  botId: nullableString,
  eventTs: nullableString,
  revokedBotUserIds: z
    .array(z.string())
    .nullish()
    .transform((value) => value ?? null),
});

const storedSlackEventPayloadV2Schema = storedSlackEventPayloadV1Schema.extend({
  teamId: z.string(),
  slackUserId: nullableString,
  senderName: nullableString,
  raw: z.record(z.string(), z.json()).optional(),
});

export type StoredSlackEventPayload = SlackEventPayload & {
  teamId: string | null;
  slackUserId: string | null;
  senderName: string | null;
};

export const CURRENT_SLACK_EVENT_PAYLOAD_SCHEMA_VERSION = 2;

/** The JSON column of a Slack `inbound_events` row, as read. */
export type StoredSlackEventPayloadColumns = {
  payloadJson: unknown;
  teamId?: string;
  slackUserId?: string | null;
  senderName?: string | null;
};

/** Reads a row's `payload_json` at `schemaVersion` into the current shape. */
export const readStoredSlackEventPayload = createStoredReader<
  StoredSlackEventPayloadColumns,
  StoredSlackEventPayload,
  1 | 2
>({
  current: CURRENT_SLACK_EVENT_PAYLOAD_SCHEMA_VERSION,
  byVersion: {
    1: (columns) =>
      storedSlackEventPayloadV1Schema
        .transform((payload) => ({
          ...payload,
          teamId: columns.teamId ?? null,
          slackUserId:
            columns.slackUserId === undefined
              ? payload.user
              : columns.slackUserId,
          senderName: columns.senderName ?? null,
        }))
        .safeParse(columns.payloadJson),
    2: (columns) =>
      storedSlackEventPayloadV2Schema.safeParse(columns.payloadJson),
  },
});
