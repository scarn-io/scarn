import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";
import {
  concurrencyGroupKindSchema,
  concurrencyGroupPerSchema,
} from "@scarn/core/pipeline-definitions/concurrency-group/contracts/concurrency-group-contracts";
import { z } from "zod";
import { taskStatusValues } from "../domain/task-entity";

/** A Task holding a place in a group, with what the UI shows to link it. */
export const concurrencyGroupHolderSchema = z.object({
  id: uuidV7Schema,
  name: z.string().nullable(),
  status: z.enum(taskStatusValues),
});

/**
 * One group instance a Task is in. `scope` is the work item ID the instance
 * is keyed by, null for a project-wide group. `liveTasks` and
 * `waitingTasks` count this instance only; `full` is true when its holders
 * fill `max`, and `heldBy` lists them, oldest first. `max` and `waiting`
 * are null for a step group without a limit.
 */
export const taskConcurrencyGroupSchema = z.object({
  groupId: uuidV7Schema,
  kind: concurrencyGroupKindSchema,
  name: z.string(),
  per: concurrencyGroupPerSchema,
  scope: z.string().nullable(),
  max: z.number().int().nullable(),
  waiting: z.number().int().nullable(),
  liveTasks: z.number().int(),
  waitingTasks: z.number().int(),
  full: z.boolean(),
  heldBy: z.array(concurrencyGroupHolderSchema),
});

export type TaskConcurrencyGroupContract = z.output<
  typeof taskConcurrencyGroupSchema
>;

export const taskConcurrencyGroupsSchema = z.array(taskConcurrencyGroupSchema);
