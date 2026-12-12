import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";
import { z } from "zod";

/** A named group's key, as named environments' names. */
export const concurrencyGroupKeySchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]*$/, "must match /^[a-z0-9][a-z0-9-]*$/");

export const concurrencyGroupKindSchema = z.enum([
  "step",
  "schedule",
  "event_rule",
  "named",
  "chat",
]);

export const concurrencyGroupPerSchema = z.enum(["workItem", "project"]);

/** A named group's definition, as pushed. */
export const concurrencyGroupDefinitionSchema = z.object({
  per: concurrencyGroupPerSchema.default("workItem"),
  max: z.number().int().min(1),
  waiting: z.number().int().min(0),
  description: z.string().optional(),
});

export const upsertConcurrencyGroupInputSchema =
  concurrencyGroupDefinitionSchema.extend({
    projectId: uuidV7Schema,
    key: concurrencyGroupKeySchema,
  });

export type UpsertConcurrencyGroupInput = z.input<
  typeof upsertConcurrencyGroupInputSchema
>;

/** `named` by default; `all` lists every kind. */
export const listConcurrencyGroupsKindSchema = z
  .enum(["named", "step", "schedule", "event_rule", "chat", "all"])
  .default("named");

export const listConcurrencyGroupsInputSchema = z.object({
  projectId: uuidV7Schema,
  kind: listConcurrencyGroupsKindSchema,
});

export type ListConcurrencyGroupsInput = z.input<
  typeof listConcurrencyGroupsInputSchema
>;

export const deleteConcurrencyGroupInputSchema = z.object({
  projectId: uuidV7Schema,
  key: concurrencyGroupKeySchema,
});

export type DeleteConcurrencyGroupInput = z.input<
  typeof deleteConcurrencyGroupInputSchema
>;

/**
 * A group that isn't deleted. `max` and `waiting` are null for a step group
 * without a limit. A step group is named by its step key, a schedule group
 * by its schedule ID, a chat group by its chat config source (`project`),
 * a named group by its key.
 */
export const concurrencyGroupSchema = z.object({
  id: uuidV7Schema,
  projectId: uuidV7Schema,
  kind: concurrencyGroupKindSchema,
  name: z.string(),
  per: concurrencyGroupPerSchema,
  max: z.number().int().nullable(),
  waiting: z.number().int().nullable(),
  description: z.string().nullable(),
  /** Tasks that haven't ended and hold a place, across every scope. */
  liveTasks: z.number().int(),
  /** Tasks waiting for a place, across every scope. */
  waitingTasks: z.number().int(),
  /**
   * What declares the group: for a named group, the keys of active steps
   * and the IDs of live schedules that join it; a step group's is its own
   * step key, a schedule group's its own schedule ID, a chat group's its
   * own source. `chatConfigs` are chat config sources (`project`).
   */
  usedBy: z.object({
    stepKeys: z.array(z.string()),
    scheduleIds: z.array(uuidV7Schema),
    eventRuleIds: z.array(uuidV7Schema),
    chatConfigs: z.array(z.string()),
  }),
  updatedAt: z.iso.datetime(),
});

export type ConcurrencyGroupContract = z.output<typeof concurrencyGroupSchema>;

export const deleteConcurrencyGroupResultSchema = z.object({
  deleted: z.literal(true),
});

export type DeleteConcurrencyGroupResult = z.output<
  typeof deleteConcurrencyGroupResultSchema
>;
