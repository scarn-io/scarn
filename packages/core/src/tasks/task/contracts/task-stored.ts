import { z } from "zod";
import type {
  AnyJsonObject,
  AnyJsonValue,
} from "@scarn/core/common/contracts/json";
import { createStoredReader } from "@scarn/core/lib/db/stored-json";
import {
  retryV1ToV2,
  storedGrantsV1,
  storedRetryV1,
  storedStepEntrypointV1,
  storedToolCallV1,
} from "@scarn/core/pipeline-definitions/step-definition/contracts/step-definition-stored";
import type {
  TaskEntrypoint,
  TaskToolCall,
} from "@scarn/core/tasks/task-run/domain/task-run-entity";
import type { Grant } from "../domain/grants";
import type { WorkItemChange } from "./work-item-change-contracts";
import { storedChatConfigV1Schema } from "@scarn/core/conversations/chat-config/contracts/chat-config-stored";
import type { ChatConfig } from "@scarn/core/conversations/chat-config/domain/chat-config";

/**
 * Read-side schemas for the JSON columns of `tasks`, one per
 * `schema_version`. The version covers all eleven columns together:
 * `entrypoint_json`, `tool_call_json`, `result_schema_json`, `input_json`,
 * `retry_json`, `environment_selection_json`, `grants_json`,
 * `held_work_item_changes_json`, `result_json`, `error_json` and
 * `chat_config_json`.
 *
 * A Task's instructions are a snapshot copied from its step definition (or
 * pipeline node) when it is created, and the worker executes from them for
 * as long as the Task lives, so every version must keep reading every row
 * written at it.
 *
 * - `entrypoint_json`, `tool_call_json` and `grants_json` reuse the frozen
 *   step-definition v1 shapes (`step-definition-stored.ts`).
 * - `retry_json` reuses the step-definition v1 entry shape, loose: a Task
 *   created by a pipeline step copies the node's `retry`, whose entries also
 *   carry `intervalSeconds`, `backoffRate` and `maxDelaySeconds`, and those
 *   are kept. In v1 `maxAttempts` counts the retries after the first
 *   attempt; v2 (the same shape) counts every attempt of a turn, so a v1
 *   row reads with each `maxAttempts` +1.
 * - `environment_selection_json` held a Task's extra connectors
 *   (`{ schemaVersion: 1, extraConnectors }`, versioned inside the JSON).
 *   Extra connectors are gone: the column is still read structurally, so
 *   a malformed row stays unreadable, but its connectors are dropped. Only
 *   `readStoredTaskRunFacts` reports their ids (`droppedExtraConnectorIds`)
 *   so a run can warn about them. Nothing writes the column any more; new
 *   rows leave it null, which every version (and an older deploy) reads.
 * - `held_work_item_changes_json` is a list of `WorkItemChange`s; rows
 *   written before the column existed read its default `[]`.
 * - `chat_config_json` is a chat Task's resolved `ChatConfig`
 *   (`storedChatConfigV1Schema`), null on every other Task. It was added
 *   at v2 without a bump (an optional field); rows written before it read
 *   null.
 * - `result_schema_json`, `input_json` and `result_json` are opaque JSON.
 * - `error_json` is a loose `{ name, message, cause? }` (as
 *   `taskStateForRun` and `maxTurnsExceeded` write it) with `name` and
 *   `message` pinned. SQL reads `tasks.error_json ->> 'message'`
 *   (`task-message-sql.ts` `taskErrorMessageSql`, and the standalone-Task
 *   search in `project-runs-sql.ts` `standaloneTaskRows`).
 *
 * Structural only: the write rules (`TaskEntity.create`, `taskGrants`,
 * `grantsSchema`) are not re-applied. The parsed document is cast to
 * {@link StoredTaskDocument}, trusting that this code wrote it through those
 * rules.
 *
 * A breaking change to any of these columns adds a new version, a stored
 * schema for it, a `vN → vN+1` converter and a fixture under
 * `tests/tasks/task/fixtures/`. See `docs/persistence/json-columns.md`.
 */

const storedTaskRetryV1 = z.array(storedRetryV1.element.loose());

const storedTaskErrorV1 = z.looseObject({
  name: z.string(),
  message: z.string(),
  cause: z.json().optional(),
});

/**
 * `environment_selection_json` v1 (frozen): a Task's extra connectors, or
 * null. Read only for the ids of the connectors it no longer adds.
 */
const storedTaskEnvironmentSelectionV1 = z
  .object({
    schemaVersion: z.literal(1),
    extraConnectors: z.array(
      z.object({
        connectorId: z.string(),
        vars: z.record(z.string(), z.object({ secret: z.string() })),
      }),
    ),
  })
  .nullish()
  .transform((selection) =>
    (selection?.extraConnectors ?? []).map((extra) => extra.connectorId),
  );

/**
 * `held_work_item_changes_json`: the frozen v1 shape of a
 * `WorkItemChange` (`work-item-change-contracts.ts`), structural only.
 */
const storedWorkItemChangeV1 = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("label"),
    workItemId: z.string(),
    add: z.array(z.string()).optional(),
    remove: z.array(z.string()).optional(),
  }),
  z.object({
    kind: z.literal("block"),
    blockedWorkItemId: z.string(),
    blockingWorkItemId: z.string(),
    remove: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal("describe"),
    workItemId: z.string(),
    description: z.string(),
    descriptionVersion: z.number(),
  }),
  z.object({
    kind: z.literal("comment"),
    workItemId: z.string(),
    body: z.string(),
  }),
  z.object({
    kind: z.literal("close"),
    workItemId: z.string(),
    reason: z.string(),
    resolution: z.string().nullable().optional(),
  }),
]);

export const storedWorkItemChangesV1 = z.array(storedWorkItemChangeV1);

const storedTaskInstructionsV1Shape = {
  entrypointJson: storedStepEntrypointV1.nullable(),
  toolCallJson: storedToolCallV1.nullable(),
  resultSchemaJson: z.json().nullable(),
  inputJson: z.json().nullable(),
};

const storedTaskInstructionsV1Schema = z.object(storedTaskInstructionsV1Shape);

const storedTaskV1Schema = z.object({
  ...storedTaskInstructionsV1Shape,
  retryJson: storedTaskRetryV1.nullable(),
  environmentSelectionJson: storedTaskEnvironmentSelectionV1,
  grantsJson: storedGrantsV1,
  heldWorkItemChangesJson: storedWorkItemChangesV1,
  resultJson: z.json().nullable(),
  errorJson: storedTaskErrorV1.nullable(),
  chatConfigJson: storedChatConfigV1Schema.nullable().default(null),
});

/** The instructions a Task's runs read from it, in the current domain shapes. */
export type StoredTaskInstructions = {
  entrypointJson: TaskEntrypoint | null;
  toolCallJson: TaskToolCall | null;
  resultSchemaJson: AnyJsonObject | null;
  inputJson: AnyJsonValue | null;
};

/** A Task's JSON columns, read into the current domain shapes. */
export type StoredTaskDocument = StoredTaskInstructions & {
  retryJson: AnyJsonValue | null;
  grants: Grant[];
  heldWorkItemChanges: WorkItemChange[];
  resultJson: AnyJsonValue | null;
  errorJson: AnyJsonValue | null;
  chatConfig: ChatConfig | null;
};

/** v2: v1 with `retry_json`'s `maxAttempts` counting every attempt. */
const storedTaskV2Schema = storedTaskV1Schema;

const toStoredTaskDocument = ({
  entrypointJson,
  toolCallJson,
  resultSchemaJson,
  inputJson,
  retryJson,
  grantsJson,
  heldWorkItemChangesJson,
  resultJson,
  errorJson,
  chatConfigJson,
}: z.output<typeof storedTaskV1Schema>) => ({
  entrypointJson,
  toolCallJson,
  resultSchemaJson,
  inputJson,
  retryJson,
  resultJson,
  errorJson,
  grants: grantsJson,
  heldWorkItemChanges: heldWorkItemChangesJson,
  chatConfig: chatConfigJson,
});

export const CURRENT_TASK_SCHEMA_VERSION = 2;

/** The JSON columns of a `tasks` row that its runs read. */
export type StoredTaskInstructionColumns = {
  entrypointJson: unknown;
  toolCallJson: unknown;
  resultSchemaJson: unknown;
  inputJson: unknown;
};

/** The JSON columns of a `tasks` row. */
export type StoredTaskColumns = StoredTaskInstructionColumns & {
  retryJson: unknown;
  environmentSelectionJson: unknown;
  grants: unknown;
  heldWorkItemChangesJson: unknown;
  resultJson: unknown;
  errorJson: unknown;
  /** Absent from rows written before the column existed; reads as null. */
  chatConfigJson?: unknown;
};

/**
 * Reads a row's JSON columns at `schemaVersion` into the current shapes, or
 * explains why they are unreadable.
 */
export const readStoredTask = createStoredReader<
  StoredTaskColumns,
  StoredTaskDocument,
  1 | 2
>({
  current: CURRENT_TASK_SCHEMA_VERSION,
  byVersion: {
    1: (columns) =>
      storedTaskV1Schema
        .transform(({ retryJson, ...rest }) => ({
          ...rest,
          retryJson: retryJson === null ? null : retryV1ToV2(retryJson),
        }))
        .transform(toStoredTaskDocument)
        .safeParse({
          ...columns,
          grantsJson: columns.grants,
        }) as z.ZodSafeParseResult<StoredTaskDocument>,
    2: (columns) =>
      storedTaskV2Schema.transform(toStoredTaskDocument).safeParse({
        ...columns,
        grantsJson: columns.grants,
      }) as z.ZodSafeParseResult<StoredTaskDocument>,
  },
});

/**
 * Reads only a Task's `grants_json`, at the Task's `schemaVersion`, for a
 * check that needs nothing else from the row.
 */
export const readStoredTaskGrants = createStoredReader<
  { grants: unknown },
  { grants: Grant[] },
  1 | 2
>({
  current: CURRENT_TASK_SCHEMA_VERSION,
  byVersion: {
    1: (columns) =>
      z
        .object({ grants: storedGrantsV1 })
        .safeParse(columns) as z.ZodSafeParseResult<{ grants: Grant[] }>,
    2: (columns) =>
      z
        .object({ grants: storedGrantsV1 })
        .safeParse(columns) as z.ZodSafeParseResult<{ grants: Grant[] }>,
  },
});

/**
 * Reads only the instruction columns a Task's runs carry (`task_runs` joins
 * them from `tasks`), at the Task's `schemaVersion`.
 */
export const readStoredTaskInstructions = createStoredReader<
  StoredTaskInstructionColumns,
  StoredTaskInstructions,
  1 | 2
>({
  current: CURRENT_TASK_SCHEMA_VERSION,
  byVersion: {
    1: (columns) =>
      storedTaskInstructionsV1Schema.safeParse(
        columns,
      ) as z.ZodSafeParseResult<StoredTaskInstructions>,
    2: (columns) =>
      storedTaskInstructionsV1Schema.safeParse(
        columns,
      ) as z.ZodSafeParseResult<StoredTaskInstructions>,
  },
});

/** The grants and chat config of a Task, in the current shapes. */
export type StoredTaskRunFacts = {
  grants: Grant[];
  /** The extra connectors a Task created before they were removed still names; no longer applied. */
  droppedExtraConnectorIds: string[];
  chatConfig: ChatConfig | null;
};

type StoredTaskRunFactsColumns = {
  grants: unknown;
  environmentSelectionJson: unknown;
  chatConfigJson: unknown;
};

const readTaskRunFactsV1 = (columns: StoredTaskRunFactsColumns) =>
  z
    .object({
      grants: storedGrantsV1,
      environmentSelectionJson: storedTaskEnvironmentSelectionV1,
      chatConfigJson: storedChatConfigV1Schema.nullable().default(null),
    })
    .transform(({ grants, environmentSelectionJson, chatConfigJson }) => ({
      grants,
      droppedExtraConnectorIds: environmentSelectionJson,
      chatConfig: chatConfigJson,
    }))
    .safeParse(columns) as z.ZodSafeParseResult<StoredTaskRunFacts>;

/**
 * Reads only a Task's `grants_json`, `environment_selection_json` (for its
 * dropped extra connectors) and `chat_config_json`, at the Task's
 * `schemaVersion`, for a run's worker context.
 */
export const readStoredTaskRunFacts = createStoredReader<
  StoredTaskRunFactsColumns,
  StoredTaskRunFacts,
  1 | 2
>({
  current: CURRENT_TASK_SCHEMA_VERSION,
  byVersion: {
    1: (columns) => readTaskRunFactsV1(columns),
    2: (columns) => readTaskRunFactsV1(columns),
  },
});
