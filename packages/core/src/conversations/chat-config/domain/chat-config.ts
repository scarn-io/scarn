import type { RepoConfig } from "@scarn/shared-core/steps";
import {
  holdsRepoWrite,
  mergeGrants,
} from "@scarn/core/tasks/task/domain/grants";
import type {
  Grant,
  PipelineDraftCreateGrant,
} from "@scarn/core/tasks/task/contracts/grants";
import type {
  ChatConfig,
  ChatConfigLayer,
  PersonChatChoice,
} from "../contracts/chat-config";

/** Repo default environment and branch, read-only, no limit, no timeout, no tools. */
export const BUILT_IN_CHAT_CONFIG: Readonly<ChatConfig> = {
  instructions: null,
  environment: null,
  git: { baseBranch: null, gitCredentials: "none" },
  concurrency: null,
  timeoutSeconds: null,
  features: { workItems: [], designer: false },
};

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
