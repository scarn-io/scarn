import { z } from "zod";
import { environmentNameSchema } from "@scarn/shared-core/environment";
import { repoBaseBranchSchema } from "@scarn/shared-core/steps";
import { concurrencyGroupKeySchema } from "@scarn/core/pipeline-definitions/concurrency-group/contracts/concurrency-group-contracts";
import {
  grantsSchema,
  type Grant,
} from "@scarn/core/tasks/task/contracts/grants";

/**
 * A chat's config (ADR 0025): how a chat Task behaves.
 *
 * - `instructions`: the chat's prompt, or null for Scarn's built-in chat
 *   prompt.
 * - `environment`: a project named environment, or null for the repo's
 *   default.
 * - `git`: the branch to start on (null for the repo's default branch) and
 *   whether container git gets the worker's credentials (`"none"`:
 *   read-only).
 * - `concurrency`: as a schedule takes it: an own limit `{ max, waiting }`
 *   counting the whole project, a named group key (`per: "project"`), or
 *   both; null for no limit. There is no `per`: a chat has no work item.
 * - `timeoutSeconds`: each run's limit, or null for none.
 * - `features.workItems`: work item grants, `project` scope only.
 * - `features.designer`: a designer chat (ADR 0029). Only
 *   `createDesignerConversation` sets it; no layer can, so a project's
 *   chats never become designer chats. A designer chat's Tasks also hold
 *   `pipelineDraft:create` on `project` ({@link chatTaskGrants}).
 *
 * A {@link ChatConfigLayer} is the same value with every field optional
 * (and no `designer`): an absent field inherits from the next layer.
 * Project chat defaults and a surface's override are layers; a chat Task
 * stores the resolved {@link ChatConfig}.
 */

export const chatGitCredentialsValues = ["auto", "none"] as const;

export type ChatGitCredentials = (typeof chatGitCredentialsValues)[number];

export type ChatEnvironment = { name: string };

export type ChatGit = {
  baseBranch: string | null;
  gitCredentials: ChatGitCredentials;
};

export type ChatConcurrencyLimit = { max: number; waiting: number };

export type ChatConcurrency = {
  limit: ChatConcurrencyLimit | null;
  group: string | null;
};

export type ChatFeatures = { workItems: Grant[]; designer: boolean };

/** The features a layer may set: a designer chat is never configured. */
export type ChatLayerFeatures = Pick<ChatFeatures, "workItems">;

export type ChatConfig = {
  instructions: string | null;
  environment: ChatEnvironment | null;
  git: ChatGit;
  concurrency: ChatConcurrency | null;
  timeoutSeconds: number | null;
  features: ChatFeatures;
};

/**
 * One source of chat config. An absent field inherits; `git` is resolved
 * sub-field by sub-field, so a layer may set only `gitCredentials`.
 */
export type ChatConfigLayer = {
  instructions?: string | null;
  environment?: ChatEnvironment | null;
  git?: Partial<ChatGit>;
  concurrency?: ChatConcurrency | null;
  timeoutSeconds?: number | null;
  features?: ChatLayerFeatures;
};

/** What the person starting a chat may choose for it (decision 11). */
export type PersonChatChoice = Pick<ChatConfigLayer, "environment" | "git">;

export const MAX_CHAT_INSTRUCTIONS_LENGTH = 50_000;

const TEMPLATE_TOKEN_PATTERN = /\{\{([^}]+)\}\}/g;

/** A chat has no input or work item, so its base branch may only read `{{env.X}}`. */
const chatBaseBranchSchema = repoBaseBranchSchema.refine(
  (baseBranch) =>
    [...baseBranch.matchAll(TEMPLATE_TOKEN_PATTERN)].every((match) =>
      (match[1] ?? "").trim().startsWith("env."),
    ),
  { message: "may only use {{env.NAME}} tokens" },
);

const chatEnvironmentInputSchema = z.strictObject({
  name: environmentNameSchema,
});

const chatGitInputSchema = z.strictObject({
  baseBranch: chatBaseBranchSchema.nullable(),
  gitCredentials: z.enum(chatGitCredentialsValues),
});

const chatConcurrencyInputSchema = z
  .strictObject({
    limit: z
      .strictObject({
        max: z.int().min(1),
        waiting: z.int().min(0),
      })
      .nullable(),
    group: concurrencyGroupKeySchema.nullable(),
  })
  .refine(
    (concurrency) => concurrency.limit !== null || concurrency.group !== null,
    {
      message: "set a limit, a group or both; use null for no limit",
    },
  );

const chatFeaturesInputSchema = z.strictObject({ workItems: grantsSchema });

const instructionsInputSchema = z
  .string()
  .trim()
  .max(MAX_CHAT_INSTRUCTIONS_LENGTH)
  .nullable()
  .transform((instructions) => (instructions === "" ? null : instructions));

/** A complete chat config as written (API, settings). */
export const chatConfigInputSchema = z.strictObject({
  instructions: instructionsInputSchema,
  environment: chatEnvironmentInputSchema.nullable(),
  git: chatGitInputSchema,
  concurrency: chatConcurrencyInputSchema.nullable(),
  timeoutSeconds: z.int().positive().nullable(),
  features: chatFeaturesInputSchema.extend({
    designer: z.boolean().default(false),
  }),
}) satisfies z.ZodType<ChatConfig>;

/** A chat config layer as written: project chat defaults, a surface override. */
export const chatConfigLayerInputSchema = z.strictObject({
  instructions: instructionsInputSchema.optional(),
  environment: chatEnvironmentInputSchema.nullable().optional(),
  git: chatGitInputSchema.partial().optional(),
  concurrency: chatConcurrencyInputSchema.nullable().optional(),
  timeoutSeconds: z.int().positive().nullable().optional(),
  features: chatFeaturesInputSchema.optional(),
}) satisfies z.ZodType<ChatConfigLayer>;

/** What a person may choose when starting a chat. */
export const personChatChoiceInputSchema = chatConfigLayerInputSchema.pick({
  environment: true,
  git: true,
});
