import { z } from "zod";
import { createStoredReader } from "@scarn/core/lib/db/stored-json";

const githubEventPayloadV1Schema = z.object({
  event: z.string().min(1),
  action: z.string().nullable(),
  installationId: z.string().nullable(),
  repo: z.object({ id: z.number(), fullName: z.string() }).nullable(),
  payload: z.record(z.string(), z.unknown()),
});

export type StoredGitHubEventPayload = z.infer<typeof githubEventPayloadV1Schema>;
export const CURRENT_GITHUB_EVENT_PAYLOAD_SCHEMA_VERSION = 1;

/** Raw provider payload is preserved; envelope fields are our versioned index. */
export const readStoredGitHubEventPayload = createStoredReader<
  { payloadJson: unknown },
  StoredGitHubEventPayload,
  1
>({
  current: CURRENT_GITHUB_EVENT_PAYLOAD_SCHEMA_VERSION,
  byVersion: {
    1: (columns) => githubEventPayloadV1Schema.safeParse(columns.payloadJson),
  },
});
