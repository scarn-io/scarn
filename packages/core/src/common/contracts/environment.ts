import { z } from "zod";
import { envVarsSchema, storedEnvVarsSchema } from "./env-vars";
import {
  environmentInputBindingsSchema,
  environmentNameSchema,
  environmentRuntimeReadSchema,
  environmentRuntimeSchema,
  rejectRemovedEnvironmentFields,
} from "@scarn/sdk/environment";

export {
  ENVIRONMENT_CONNECTORS_REMOVED_MESSAGE,
  environmentContentSchema,
  environmentFieldsSchema,
  environmentInputBindingsSchema,
  environmentNameSchema,
  environmentRuntimeReadSchema,
  environmentRuntimeSchema,
  findHostSetupVar,
  hostSetupVarMessage,
  resolvedEnvironmentRefSchema,
  storedEnvironmentContentSchema,
  storedEnvironmentFieldsSchema,
  storedEnvironmentRuntimeSchema,
} from "@scarn/sdk/environment";
export type {
  EnvironmentContentInput,
  ResolvedEnvironmentRef,
  StoredEnvironmentContent as EnvironmentContent,
} from "@scarn/sdk/environment";

/**
 * A named environment and its input bindings: literals and `{{input.…}}`
 * templates over the step's input. Unbound inputs take their defaults from
 * the environment, so defaults are never copied in.
 */
const namedEnvironmentRefSchema = z.strictObject({
  kind: z.literal("named"),
  name: environmentNameSchema,
  inputs: environmentInputBindingsSchema.optional(),
});

const namedEnvironmentRefReadSchema = namedEnvironmentRefSchema.extend({
  inputs: z.record(z.string(), z.string()).optional(),
});

const inlineEnvironmentRefSchema = z.strictObject(
  {
    kind: z.literal("inline"),
    runtime: environmentRuntimeSchema.optional(),
    envJson: envVarsSchema.nullish(),
  },
  { error: rejectRemovedEnvironmentFields },
);

export const environmentRefSchema = z
  .discriminatedUnion("kind", [
    namedEnvironmentRefSchema,
    inlineEnvironmentRefSchema,
  ])
  .nullable();

export const environmentRefReadSchema = z
  .discriminatedUnion("kind", [
    namedEnvironmentRefReadSchema,
    inlineEnvironmentRefSchema.extend({
      runtime: environmentRuntimeReadSchema.optional(),
      envJson: storedEnvVarsSchema.nullish(),
    }),
  ])
  .nullable();

export type EnvironmentRef = z.output<typeof environmentRefSchema>;
