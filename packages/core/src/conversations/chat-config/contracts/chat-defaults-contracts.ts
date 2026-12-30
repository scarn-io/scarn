import { z } from "zod";
import { grantSchema } from "@scarn/core/tasks/task/contracts/grants";
import {
  chatConfigLayerInputSchema,
  chatGitCredentialsValues,
  type ChatConfig,
} from "./chat-config";

/**
 * `GET` / `PATCH /projects/:projectId/chat-defaults` (decision 11 of
 * `docs/plans/explicit-chats.md`).
 *
 * The body of a `PATCH` replaces the project's chat defaults as a whole:
 * `{ chatDefaults: layer }` stores `layer` (an absent field inherits the
 * built-in default, an explicit null sets "none" / "Scarn's built-in"),
 * and `{ chatDefaults: null }` resets every field to the built-in default.
 */
export const updateProjectChatDefaultsBodySchema = z.strictObject({
  chatDefaults: chatConfigLayerInputSchema.nullable(),
});

export type UpdateProjectChatDefaultsBody = z.input<
  typeof updateProjectChatDefaultsBodySchema
>;

const chatEnvironmentSchema = z.object({ name: z.string() });

const chatConcurrencySchema = z.object({
  limit: z.object({ max: z.number(), waiting: z.number() }).nullable(),
  group: z.string().nullable(),
});

const gitCredentialsSchema = z.enum(chatGitCredentialsValues);

export const chatConfigSchema = z.object({
  instructions: z.string().nullable(),
  environment: chatEnvironmentSchema.nullable(),
  git: z.object({
    baseBranch: z.string().nullable(),
    gitCredentials: gitCredentialsSchema,
  }),
  concurrency: chatConcurrencySchema.nullable(),
  timeoutSeconds: z.number().nullable(),
  features: z.object({
    workItems: z.array(grantSchema),
    designer: z.boolean(),
  }),
}) satisfies z.ZodType<ChatConfig>;

export const chatConfigLayerSchema = z.object({
  instructions: z.string().nullable().optional(),
  environment: chatEnvironmentSchema.nullable().optional(),
  git: z
    .object({
      baseBranch: z.string().nullable().optional(),
      gitCredentials: gitCredentialsSchema.optional(),
    })
    .optional(),
  concurrency: chatConcurrencySchema.nullable().optional(),
  timeoutSeconds: z.number().nullable().optional(),
  features: z.object({ workItems: z.array(grantSchema) }).optional(),
});

/** A surface whose chats start from the project's chat defaults. */
export const chatDefaultsInheritorSchema = z.object({
  kind: z.enum(["web"]),
});

export type ChatDefaultsInheritor = z.infer<typeof chatDefaultsInheritorSchema>;

/**
 * The project's chat defaults as stored (null: every field built-in), the
 * config a new web chat gets from them (`effective`: each absent field
 * filled from the built-in defaults), and the surfaces that inherit them.
 */
export const projectChatDefaultsSchema = z.object({
  chatDefaults: chatConfigLayerSchema.nullable(),
  effective: chatConfigSchema,
  inheritedBy: z.array(chatDefaultsInheritorSchema),
});

export type ProjectChatDefaults = z.infer<typeof projectChatDefaultsSchema>;
