import { z } from "zod";
import { createStoredReader } from "@scarn/core/lib/db/stored-json";
import type { SlackEventPayload } from "../domain/slack-inbound-event";

/**
 * Read-side schemas for `slack_inbound_events.payload_json`, one per
 * `schema_version`. The column holds a parsed subset of Slack's event (the
 * fields processing reads), in our own camelCase shape, not the raw event:
 * rows are kept for 30 days and Slack's event carries far more than we use.
 *
 * Structural only; unknown keys are stripped. A breaking change adds a new
 * version, a stored schema, a `vN → vN+1` converter and a fixture under
 * `tests/integrations/slack-events/fixtures/`. See
 * `docs/persistence/json-columns.md`.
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

export const CURRENT_SLACK_EVENT_PAYLOAD_SCHEMA_VERSION = 1;

/** The JSON column of a `slack_inbound_events` row, as read. */
export type StoredSlackEventPayloadColumns = { payloadJson: unknown };

/** Reads a row's `payload_json` at `schemaVersion` into the current shape. */
export const readStoredSlackEventPayload = createStoredReader<
  StoredSlackEventPayloadColumns,
  SlackEventPayload,
  1
>({
  current: CURRENT_SLACK_EVENT_PAYLOAD_SCHEMA_VERSION,
  byVersion: {
    1: (columns) =>
      storedSlackEventPayloadV1Schema.safeParse(columns.payloadJson),
  },
});
