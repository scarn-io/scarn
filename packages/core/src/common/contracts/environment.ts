import { z } from "zod";
import { envVarsSchema, storedEnvVarsSchema } from "./env-vars";
import {
  environmentNameSchema,
  environmentRuntimeReadSchema,
  environmentRuntimeSchema,
  rejectRemovedEnvironmentFields,
} from "@scarn/sdk/environment";

export {
  ENVIRONMENT_CONNECTORS_REMOVED_MESSAGE,
  environmentContentSchema,
  environmentFieldsSchema,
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

const namedEnvironmentRefSchema = z.strictObject({
  kind: z.literal("named"),
  name: environmentNameSchema,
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
    namedEnvironmentRefSchema,
    inlineEnvironmentRefSchema.extend({
      runtime: environmentRuntimeReadSchema.optional(),
      envJson: storedEnvVarsSchema.nullish(),
    }),
  ])
  .nullable();

export type EnvironmentRef = z.output<typeof environmentRefSchema>;
