import { z } from "zod";
import { environmentNameSchema } from "@scarn/shared-core/environment";
import { repoBaseBranchSchema, type RepoConfig } from "@scarn/shared-core/steps";
import { concurrencyGroupKeySchema } from "@scarn/core/pipeline-definitions/concurrency-group/contracts/concurrency-group-contracts";
import {
  grantsSchema,
  holdsRepoWrite,
  mergeGrants,
  type Grant,
  type PipelineDraftCreateGrant,
} from "@scarn/core/tasks/task/domain/grants";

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

/** Repo default environment and branch, read-only, no limit, no timeout, no tools. */
export const BUILT_IN_CHAT_CONFIG: Readonly<ChatConfig> = {
  instructions: null,
  environment: null,
  git: { baseBranch: null, gitCredentials: "none" },
  concurrency: null,
  timeoutSeconds: null,
  features: { workItems: [], designer: false },
};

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

export type ChatConfigLayers = {
  person?: PersonChatChoice | null;
  surface?: ChatConfigLayer | null;
  project?: ChatConfigLayer | null;
};

const firstSet = <T>(values: readonly (T | undefined)[], fallback: T): T => {
  for (const value of values) {
    if (value !== undefined) return value;
  }
  return fallback;
};

/**
 * The chat config a new conversation gets (decision 10), field by field,
 * first set wins: the person's choice (environment and git only), the
 * surface's override, the project's chat defaults, then
 * {@link BUILT_IN_CHAT_CONFIG}. `git.baseBranch` and `git.gitCredentials`
 * resolve separately; every other field resolves as a whole.
 */
export const resolveChatConfig = (layers: ChatConfigLayers): ChatConfig => {
  const person = layers.person ?? {};
  const surface = layers.surface ?? {};
  const project = layers.project ?? {};
  const ordered: readonly ChatConfigLayer[] = [person, surface, project];
  const configLayers: readonly ChatConfigLayer[] = [surface, project];
  const builtIn = BUILT_IN_CHAT_CONFIG;
  const concurrency = firstSet(
    configLayers.map((layer) => layer.concurrency),
    builtIn.concurrency,
  );
  const environment = firstSet(
    ordered.map((layer) => layer.environment),
    builtIn.environment,
  );
  return {
    instructions: firstSet(
      configLayers.map((layer) => layer.instructions),
      builtIn.instructions,
    ),
    environment: environment === null ? null : { ...environment },
    git: {
      baseBranch: firstSet(
        ordered.map((layer) => layer.git?.baseBranch),
        builtIn.git.baseBranch,
      ),
      gitCredentials: firstSet(
        ordered.map((layer) => layer.git?.gitCredentials),
        builtIn.git.gitCredentials,
      ),
    },
    concurrency:
      concurrency === null
        ? null
        : {
            limit: concurrency.limit === null ? null : { ...concurrency.limit },
            group: concurrency.group,
          },
    timeoutSeconds: firstSet(
      configLayers.map((layer) => layer.timeoutSeconds),
      builtIn.timeoutSeconds,
    ),
    features: {
      workItems: firstSet(
        configLayers.map((layer) => layer.features?.workItems),
        builtIn.features.workItems,
      ).map((grant) => ({ ...grant })),
      designer: false,
    },
  };
};

/**
 * A designer chat's config (ADR 0029): the project's chat config with the
 * built-in designer instructions, read-only git, no work item grants and
 * `designer` on, so its Tasks hold `pipelineDraft:create`
 * ({@link chatTaskGrants}).
 */
export const toDesignerChatConfig = (
  config: ChatConfig,
  instructions: string,
): ChatConfig => ({
  ...config,
  instructions,
  git: { ...config.git, gitCredentials: "none" },
  features: { workItems: [], designer: true },
});

const PIPELINE_DRAFT_CREATE: PipelineDraftCreateGrant = {
  resource: "pipelineDraft",
  action: "create",
  scope: "project",
};

/**
 * The grants a chat's Tasks hold: its config's `features.workItems`, plus
 * `pipelineDraft:create` on `project` in a designer chat (decision 12 of
 * `docs/plans/pipeline-builder.md`), which saves its drafts under the
 * chat's builder session. A follow-up copies its Task's grants.
 */
export const chatTaskGrants = (config: ChatConfig): Grant[] =>
  mergeGrants(
    config.features.workItems,
    config.features.designer ? [PIPELINE_DRAFT_CREATE] : [],
  );

/**
 * Whether a chat's Tasks start with the repo grant (ADR 0031, decisions 6
 * and 7): its config has `gitCredentials: "auto"` and a person who holds
 * `code:write` starts it. A chat with no such starter starts read-only.
 */
export const chatStartsWithRepoWrite = (
  config: ChatConfig,
  starterMayWriteCode: boolean,
): boolean => config.git.gitCredentials === "auto" && starterMayWriteCode;

/**
 * The repo config a chat run's worker gets. A chat's `gitCredentials` only
 * decides whether it starts with the repo grant (ADR 0031, decisions 6 and
 * 11), so a chat Task holding that grant, approved later included, gets
 * credentials as an `"auto"` chat would. A step's `gitCredentials` is its
 * author's choice and is never passed through here.
 */
export const chatRunRepoConfig = (
  repo: RepoConfig,
  grants: readonly Grant[],
): RepoConfig =>
  holdsRepoWrite(grants) ? { ...repo, gitCredentials: "auto" } : repo;

/**
 * Why `grants` can't be a chat's, one message per grant; empty when they
 * can. A chat has no work item, so only `project` grants apply, and it is
 * an agent, so not `update` on `project`, which only code steps use.
 */
export const chatGrantRefusals = (grants: readonly Grant[]): string[] =>
  grants.flatMap((grant) => {
    if (grant.resource === "store") {
      return [
        `A chat may not hold ${grant.action} on store, which only code steps use`,
      ];
    }
    if (grant.resource === "files") {
      return [
        `A chat may not hold ${grant.action} on files, which only code steps use`,
      ];
    }
    if (grant.scope !== "project") {
      return [
        `A chat may only hold grants on project, not ${grant.action} on ${grant.scope}`,
      ];
    }
    return grant.action === "update"
      ? ["A chat may not hold update on project, which only code steps use"]
      : [];
  });
