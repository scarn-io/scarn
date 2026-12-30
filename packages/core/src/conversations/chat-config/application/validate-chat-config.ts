import { findBaseBranchEnvProblems } from "@scarn/shared-core/steps";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { ConcurrencyGroupRepo } from "@scarn/core/pipeline-definitions/concurrency-group/application/concurrency-group-repo";
import { ConcurrencyGroupNotFoundError } from "@scarn/core/pipeline-definitions/concurrency-group/domain/concurrency-group-not-found-error";
import type { EnvironmentRepo } from "@scarn/core/pipeline-definitions/environment/application/environment-repo";
import { chatGrantRefusals, resolveChatConfig } from "../domain/chat-config";
import { type ChatConfigLayer } from "../contracts/chat-config";
import {
  ChatConfigBaseBranchInvalidError,
  ChatConfigEnvironmentNotFoundError,
  ChatConfigGrantScopeError,
  ChatConfigGroupNeedsWorkItemError,
} from "../domain/chat-config-errors";

export type ValidateChatConfigDeps = {
  environmentRepo: Pick<EnvironmentRepo, "findLiveWithLatestVersionByName">;
  concurrencyGroupRepo: Pick<ConcurrencyGroupRepo, "findByName">;
};

export type ValidateChatConfigInput = {
  projectId: UuidV7;
  /** What is being saved: a layer (project chat defaults, a surface override) or a resolved config. */
  config: ChatConfigLayer;
  /**
   * What `config` inherits its absent fields from: the project's chat
   * defaults when saving a surface override, nothing when saving the
   * project's own. Only read to check the effective base branch against
   * the effective environment.
   */
  inherited?: ChatConfigLayer | null;
};

/**
 * Checks a chat config before it is saved, and again when a chat starts
 * (ADR 0025): every grant is `project`-scoped; a named environment exists
 * and isn't deleted; a named group exists, isn't deleted and is
 * `per: "project"`; and when `config` sets the environment or the base
 * branch, every `{{env.X}}` in the effective base branch is a declared,
 * non-secret var of the effective environment (the repo's default
 * environment declares none). Throws the first problem as a 422.
 */
export const validateChatConfig = async (
  { projectId, config, inherited }: ValidateChatConfigInput,
  deps: ValidateChatConfigDeps,
  dbExecutor?: DbExecutor,
): Promise<void> => {
  const refusals = chatGrantRefusals(config.features?.workItems ?? []);
  if (refusals.length > 0) throw new ChatConfigGrantScopeError(refusals);

  const effective = resolveChatConfig({
    surface: config,
    project: inherited ?? null,
  });

  let vars: Parameters<typeof findBaseBranchEnvProblems>[1] = [];
  if (config.environment != null) {
    const found = await deps.environmentRepo.findLiveWithLatestVersionByName(
      projectId,
      config.environment.name,
      dbExecutor,
    );
    if (found === null) {
      throw new ChatConfigEnvironmentNotFoundError(config.environment.name);
    }
    vars = found.latestVersion.content.vars ?? [];
  } else if (effective.environment !== null) {
    const found = await deps.environmentRepo.findLiveWithLatestVersionByName(
      projectId,
      effective.environment.name,
      dbExecutor,
    );
    vars = found?.latestVersion.content.vars ?? [];
  }

  const setsBaseBranchOrEnvironment =
    config.environment !== undefined || config.git?.baseBranch !== undefined;
  const baseBranch = effective.git.baseBranch;
  if (setsBaseBranchOrEnvironment && baseBranch !== null) {
    const [problem] = findBaseBranchEnvProblems(baseBranch, vars);
    if (problem !== undefined) {
      throw new ChatConfigBaseBranchInvalidError(
        problem,
        effective.environment?.name ?? null,
      );
    }
  }

  const groupName = config.concurrency?.group ?? null;
  if (groupName !== null) {
    const group = await deps.concurrencyGroupRepo.findByName(
      { projectId, kind: "named", name: groupName },
      dbExecutor,
    );
    if (group === null || group.isDeleted) {
      throw new ConcurrencyGroupNotFoundError([groupName]);
    }
    if (group.per !== "project") {
      throw new ChatConfigGroupNeedsWorkItemError(groupName);
    }
  }
};
