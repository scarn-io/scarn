import { z } from "zod";
import {
  envVarsSchema,
  storedEnvVarsSchema,
} from "@scarn/shared-core/environment";
import {
  environmentInputBindingsSchema,
  environmentNameSchema,
  environmentRuntimeReadSchema,
  environmentRuntimeSchema,
  rejectRemovedEnvironmentFields,
} from "./environment-format";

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
