import {
  environmentFieldsSchema,
  environmentInputBindingsSchema,
  environmentNameSchema,
} from "@scarn/core/pipeline-definitions/environment/contracts/environment-format";
import { environmentRefSchema } from "@scarn/core/pipeline-definitions/environment/contracts/environment-ref";
import {
  envVarSpecSchema,
  envVarsSchema,
} from "@scarn/shared-core/environment";
import {
  healthChecksSchema,
  openCodeMcpServersSchema,
  plaintextMcpValueIssues,
  repoConfigInputSchema,
} from "@scarn/shared-core/steps";
import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";
import { z } from "zod";

/**
 * Write-side (strict) schemas for a task execution config (D6). Every rule a
 * new row must satisfy lives here or in `TaskExecutionConfigEntity.create`;
 * reads go through the structural schemas in
 * `task-execution-config-stored.ts` instead, so tightening a rule here never
 * makes a stored row unreadable.
 */

export {
  envVarAppliesValues,
  type EnvVarApplies,
} from "@scarn/shared-core/environment";

/**
 * The SDK's env var entry, including `applies` (D13): which process the
 * variable reaches, `agent` by default.
 */
export const taskExecutionConfigEnvVarSchema = envVarSpecSchema;

export const taskExecutionConfigEnvVarsSchema = envVarsSchema;

export type TaskExecutionConfigEnvVar = z.output<
  typeof taskExecutionConfigEnvVarSchema
>;
export type TaskExecutionConfigEnvVarsInput = z.input<
  typeof taskExecutionConfigEnvVarsSchema
>;

/**
 * `OpenCodeMcpServers` with D10's secret rule: every `environment` value of a
 * `local` server and every `headers` value of a `remote` server is written as
 * `{env:VAR}` (a remote header may also use `{basic:USER_VAR:PASS_VAR}`).
 */
export const taskExecutionConfigMcpServersSchema =
  openCodeMcpServersSchema.superRefine((servers, context) => {
    for (const [key, server] of Object.entries(servers)) {
      for (const { path, message } of plaintextMcpValueIssues(server)) {
        context.addIssue({ code: "custom", path: [key, ...path], message });
      }
    }
  });

export const taskExecutionConfigHealthChecksSchema = healthChecksSchema;

export const taskExecutionConfigGitSchema = repoConfigInputSchema;

export type TaskExecutionConfigGitInput = z.input<
  typeof taskExecutionConfigGitSchema
>;

/** Every override field of a config, each `null` when the repo's own config applies. */
export const taskExecutionConfigContentSchema = z
  .object({
    environment: z
      .discriminatedUnion("kind", [
        environmentFieldsSchema.extend({ kind: z.literal("inline") }),
        z.strictObject({
          kind: z.literal("named"),
          name: environmentNameSchema,
          inputs: environmentInputBindingsSchema.optional(),
        }),
      ])
      .nullable(),
    git: taskExecutionConfigGitSchema.nullable(),
    mcp: taskExecutionConfigMcpServersSchema.nullable(),
    healthChecks: taskExecutionConfigHealthChecksSchema.nullable(),
  })
  .strict();

export type TaskExecutionConfigContentInput = z.input<
  typeof taskExecutionConfigContentSchema
>;

/**
 * A step definition's public overrides. `resolveTaskExecutionConfig` maps
 * the environment ref into the stored content and deduplicates its row.
 */
export const resolveTaskExecutionConfigInputSchema = z.object({
  projectId: uuidV7Schema,
  environment: environmentRefSchema.optional(),
  repo: repoConfigInputSchema.nullable().optional(),
  opencodeMcpJson: taskExecutionConfigMcpServersSchema.nullable().optional(),
  healthChecksJson: taskExecutionConfigHealthChecksSchema.nullable().optional(),
});

export type ResolveTaskExecutionConfigInput = z.input<
  typeof resolveTaskExecutionConfigInputSchema
>;
