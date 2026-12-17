import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { UsernameReader } from "@scarn/core/organizations/organization/application/username-reader";
import {
  CodeWriteRequiredError,
  userMayWriteCode,
} from "@scarn/core/projects/project/application/code-write";
import type { ProjectRepo } from "@scarn/core/projects/project/application/project-repo";
import type { PipelineGraphRepo } from "@scarn/core/pipeline-definitions/pipeline-graph/application/pipeline-graph-repo";
import type { PipelineGraphVersionRepo } from "@scarn/core/pipeline-definitions/pipeline-graph/application/pipeline-graph-version-repo";
import {
  pipelineVersionWritesRepo,
  type PipelineVersionWritesRepoDeps,
} from "@scarn/core/pipeline-definitions/pipeline-graph/application/pipeline-version-writes-repo";
import type { StepDefinitionRepo } from "@scarn/core/pipeline-definitions/step-definition/application/step-definition-repo";
import { stepWritesRepo } from "@scarn/core/tasks/task/application/start-task-from-step-definition";
import type {
  AutomationDocument,
  AutomationTargetJson,
} from "@scarn/sdk/contracts/automation-document";
import type { AutomationEntity } from "../domain/automation-entity";
import type { AutomationRepo } from "./automation-repo";

export type AutomationCodeWriteDeps = {
  automationRepo: Pick<AutomationRepo, "loadMany">;
  projectRepo: Pick<ProjectRepo, "loadAccess">;
  usernameReader: UsernameReader;
};

/**
 * Null when whoever enabled `automationId` holds `code:write`, so the
 * automation may start a Task that writes to the repo (decision 7 of
 * `docs/plans/github-app-repo-access.md`); otherwise the
 * `CODE_WRITE_REQUIRED` error, naming the enabler and who must re-enable it.
 */
export const automationEnablerCodeWriteError = async (
  automationId: UuidV7,
  deps: AutomationCodeWriteDeps,
  tx: DbExecutor,
): Promise<CodeWriteRequiredError | null> => {
  const [automation] = await deps.automationRepo.loadMany([automationId], tx);
  if (!automation) {
    return new CodeWriteRequiredError(
      "This writes to the project's repo, but its automation is gone",
      { automationId },
    );
  }
  return await enablerCodeWriteError(automation, deps, tx);
};

/**
 * {@link automationEnablerCodeWriteError} on an automation already loaded.
 * A work-item automation is never enabled, so it isn't checked here.
 */
export const enablerCodeWriteError = async (
  automation: AutomationEntity,
  deps: Omit<AutomationCodeWriteDeps, "automationRepo">,
  tx: DbExecutor,
): Promise<CodeWriteRequiredError | null> => {
  if (automation.scope !== "project") return null;
  const enablerId = automation.enabledByUserId;
  if (
    enablerId !== null &&
    (await userMayWriteCode(automation.projectId, enablerId, deps, tx))
  ) {
    return null;
  }
  const meta = { automationKey: automation.key, enabledByUserId: enablerId };
  if (enablerId === null) {
    return new CodeWriteRequiredError(
      `Automation ${automation.key} writes to the project's repo, but no one with the code:write permission enabled it. Someone with code:write must re-enable it.`,
      meta,
    );
  }
  const username = (
    await deps.usernameReader.loadUsernamesByUserId([enablerId], tx)
  ).get(enablerId)?.username;
  const enabler = username ? `@${username}` : "the person who enabled it";
  return new CodeWriteRequiredError(
    `Automation ${automation.key} writes to the project's repo, but ${enabler} no longer has the code:write permission. ${username ? `@${username} or someone else` : "Someone"} with code:write must re-enable it.`,
    meta,
  );
};

export type AutomationWritesRepoDeps = PipelineVersionWritesRepoDeps & {
  automationRepo: Pick<AutomationRepo, "loadLatestActiveVersion">;
  stepDefinitionRepo: Pick<
    StepDefinitionRepo,
    "listLatestActiveByKeys" | "loadMany"
  >;
  pipelineGraphRepo: Pick<PipelineGraphRepo, "findHandleByKey">;
  pipelineGraphVersionRepo: Pick<PipelineGraphVersionRepo, "load">;
};

const targetsOf = (document: AutomationDocument): AutomationTargetJson[] =>
  document.rules.flatMap((rule) => [
    ...rule.next.routes,
    ...(rule.next.otherwise ? [rule.next.otherwise] : []),
  ]);

const targetWritesRepo = async (
  projectId: UuidV7,
  target: AutomationTargetJson,
  deps: AutomationWritesRepoDeps,
  tx: DbExecutor,
): Promise<boolean> => {
  if (target.kind === "step") {
    const [step] = await deps.stepDefinitionRepo.listLatestActiveByKeys(
      projectId,
      [target.to],
      tx,
    );
    return step ? await stepWritesRepo(step, deps, tx) : false;
  }
  if (target.kind === "pipeline") {
    const handle = await deps.pipelineGraphRepo.findHandleByKey(
      projectId,
      target.to,
      tx,
    );
    const version =
      handle && !handle.isArchived && handle.currentVersionId
        ? await deps.pipelineGraphVersionRepo.load(handle.currentVersionId, tx)
        : null;
    return version ? await pipelineVersionWritesRepo(version, deps, tx) : false;
  }
  return false;
};

/**
 * Whether a target of `automation`'s latest version starts a step, or a
 * pipeline with a step, that writes to the repo. Steps and pipelines are
 * read as they are now; a target that doesn't resolve doesn't count.
 */
export const automationWritesRepo = async (
  automation: AutomationEntity,
  deps: AutomationWritesRepoDeps,
  tx: DbExecutor,
): Promise<boolean> => {
  const version = await deps.automationRepo.loadLatestActiveVersion(
    automation.id,
    tx,
  );
  if (!version) return false;
  for (const target of targetsOf(version.document)) {
    if (await targetWritesRepo(automation.projectId, target, deps, tx)) {
      return true;
    }
  }
  return false;
};
