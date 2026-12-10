import { z } from "zod";
import { createStoredReader } from "@scarn/core/lib/db/stored-json";
import type { StoredOutboxResultColumns } from "@scarn/core/lib/outbox/outbox-handler";

/** What a sent `slack.message` recorded: the posted message's `ts`. */
export type SlackMessageResult = { ts: string };

const storedSlackMessageResultV1Schema = z.object({ ts: z.string() });

/** Reads a `slack.message` row's `result_json` at `schemaVersion`. */
export const readStoredSlackMessageResult = createStoredReader<
  StoredOutboxResultColumns,
  SlackMessageResult,
  1
>({
  current: 1,
  byVersion: {
    1: (columns) =>
      storedSlackMessageResultV1Schema.safeParse(columns.resultJson),
  },
});
