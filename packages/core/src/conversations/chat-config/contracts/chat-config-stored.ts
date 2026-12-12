import { z } from "zod";
import { createStoredReader } from "@scarn/core/lib/db/stored-json";
import { storedGrantsV1 } from "@scarn/core/pipeline-definitions/step-definition/contracts/step-definition-stored";
import type { Grant } from "@scarn/core/tasks/task/domain/grants";
import type { ChatConfig, ChatConfigLayer } from "../domain/chat-config";

/**
 * Read-side schemas for stored chat config, one per `schema_version`:
 * `projects.chat_defaults_json` (the project's chat defaults, a layer read
 * at `projects.schema_version`) and `tasks.chat_config_json` (a chat Task's
 * resolved config, read at `tasks.schema_version`). A null defaults column
 * means every field is the built-in default; an absent field inherits. A
 * null Task column means the Task isn't a chat.
 *
 * Structural only: unknown keys are stripped and write-time rules (name
 * patterns, `max >= 1`, grant shapes and scopes, the `{{env.X}}`-only base
 * branch) are not re-applied, so tightening a write rule never makes a
 * stored row unreadable. A `gitCredentials` this code doesn't know reads as
 * absent (inherit). A breaking change adds a new version, a stored schema
 * for it, a `vN → vN+1` converter and a fixture under
 * `tests/conversations/chat-config/fixtures/`.
 */

const storedChatConcurrencyV1 = z.object({
  limit: z.object({ max: z.number(), waiting: z.number() }).nullable(),
  group: z.string().nullable(),
});

export const storedChatConfigLayerV1Schema = z
  .object({
    instructions: z.string().nullable().optional(),
    environment: z.object({ name: z.string() }).nullable().optional(),
    git: z
      .object({
        baseBranch: z.string().nullable().optional(),
        gitCredentials: z.string().optional(),
      })
      .optional(),
    concurrency: storedChatConcurrencyV1.nullable().optional(),
    timeoutSeconds: z.number().nullable().optional(),
    features: z.object({ workItems: storedGrantsV1 }).optional(),
  })
  .transform(({ git, features, ...rest }): ChatConfigLayer => {
    const layer: ChatConfigLayer = { ...rest };
    if (git !== undefined) {
      const { gitCredentials, ...gitRest } = git;
      layer.git = {
        ...gitRest,
        ...(gitCredentials === "auto" || gitCredentials === "none"
          ? { gitCredentials }
          : {}),
      };
    }
    if (features !== undefined) {
      layer.features = { workItems: features.workItems as Grant[] };
    }
    return layer;
  });

/**
 * A chat Task's resolved config in `tasks.chat_config_json`: every field
 * present. A `gitCredentials` this code doesn't know reads as `"none"`
 * (read-only), the safe default. `features.designer` (ADR 0029) was added
 * without a version: a config stored before it reads as off.
 */
export const storedChatConfigV1Schema = z
  .object({
    instructions: z.string().nullable(),
    environment: z.object({ name: z.string() }).nullable(),
    git: z.object({
      baseBranch: z.string().nullable(),
      gitCredentials: z.string(),
    }),
    concurrency: storedChatConcurrencyV1.nullable(),
    timeoutSeconds: z.number().nullable(),
    features: z.object({
      workItems: storedGrantsV1,
      designer: z.boolean().optional(),
    }),
  })
  .transform(({ git, features, ...rest }): ChatConfig => ({
    ...rest,
    git: {
      baseBranch: git.baseBranch,
      gitCredentials: git.gitCredentials === "auto" ? "auto" : "none",
    },
    features: {
      workItems: features.workItems as Grant[],
      designer: features.designer === true,
    },
  }));

export const CURRENT_CHAT_DEFAULTS_SCHEMA_VERSION = 1;

/** The chat defaults column of a `projects` row, as read. */
export type StoredChatDefaultsColumns = { chatDefaultsJson: unknown };

/**
 * Reads a project's `chat_defaults_json` at `schemaVersion`: null when the
 * column is null (built-in defaults), or explains why it is unreadable.
 */
export const readStoredChatDefaults = createStoredReader<
  StoredChatDefaultsColumns,
  ChatConfigLayer | null,
  1
>({
  current: CURRENT_CHAT_DEFAULTS_SCHEMA_VERSION,
  byVersion: {
    1: (columns) =>
      storedChatConfigLayerV1Schema
        .nullable()
        .safeParse(columns.chatDefaultsJson),
  },
});
