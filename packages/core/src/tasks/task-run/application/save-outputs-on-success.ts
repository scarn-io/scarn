import type { Logger } from "@scarn/observability/logging";
import type { ObjectStore } from "@scarn/core/artifacts/object-store";
import type { AnyJsonValue } from "@scarn/core/common/contracts/json";
import type { UsageMeterRepo } from "@scarn/core/billing/usage-meter/application/usage-meter-repo";
import type { ProjectFileRepo } from "@scarn/core/files/project-file/application/project-file-repo";
import { saveStepOutputs } from "@scarn/core/files/project-file/application/save-step-outputs";
import { FILES_ERROR_CODES } from "@scarn/core/files/project-file/contracts/project-file-limits";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { InMemoryDomainEventDispatcher } from "@scarn/core/lib/domain-events/in-memory-domain-event-dispatcher";
import { CoreError, InvariantViolationError } from "@scarn/core/lib/errors";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { StepDefinitionRepo } from "@scarn/core/pipeline-definitions/step-definition/application/step-definition-repo";
import type { ProjectRepo } from "@scarn/core/projects/project/application/project-repo";
import type { ArtifactRepo } from "@scarn/core/tasks/task-artifact/application/artifact-repo";
import { filesGrantsOf } from "@scarn/core/tasks/task/domain/grants";
import {
  TASK_ERROR_NAMES,
  type NamedError,
} from "@scarn/core/tasks/task/domain/run-error";
import type { TaskEntity } from "@scarn/core/tasks/task/domain/task-entity";
import type { TaskRunEntity } from "../domain/task-run-entity";
import type { ClaimingUserDeps } from "./task-run-claim-helpers";

export type SaveOutputsOnSuccessDeps = ClaimingUserDeps & {
  stepDefinitionRepo: Pick<StepDefinitionRepo, "load">;
  projectFileRepo: Pick<
    ProjectFileRepo,
    "findByPath" | "usageByProject" | "upsertWrite"
  >;
  projectRepo: Pick<ProjectRepo, "load">;
  artifactRepo: Pick<ArtifactRepo, "listByTask">;
  usageMeterRepo?: UsageMeterRepo | undefined;
  objectStore?: ObjectStore | null | undefined;
  domainEventDispatcher?: InMemoryDomainEventDispatcher | undefined;
  timeProvider: TimeProvider;
  logger?: Logger | undefined;
};

const saveFailed = (error: Error): NamedError => {
  const coreError = error instanceof CoreError ? error : null;
  return {
    name: TASK_ERROR_NAMES.filesSaveFailed,
    message: `The step's outputs couldn't be saved to Files: ${error.message}`,
    cause: {
      code: FILES_ERROR_CODES.saveFailed,
      errorCode: coreError?.code ?? null,
      ...(coreError?.meta === undefined
        ? {}
        : { meta: JSON.parse(JSON.stringify(coreError.meta)) as AnyJsonValue }),
    },
  };
};

/**
 * Saves a succeeded run's outputs into its project's Files by its step's
 * `saveOutputs` rules (`saveStepOutputs`), in a savepoint of the completion
 * transaction `tx`, as the run with its Task's files grants. Returns null
 * when it saved (or had nothing to save), or the `Scarn.FilesSaveFailed`
 * error the run fails with instead; the savepoint then leaves no file
 * changed. Objects of replaced files are added to `objectsToDelete`, for
 * deletion once `tx` commits. Only a Task holding a files write or delete
 * grant can have rules, so others skip loading the step.
 */
export const saveOutputsOnSuccess = async (
  run: TaskRunEntity,
  task: TaskEntity,
  objectsToDelete: Set<string>,
  deps: SaveOutputsOnSuccessDeps,
  tx: DbExecutor,
): Promise<NamedError | null> => {
  const grants = filesGrantsOf(task.grants);
  if (
    task.stepDefinitionId === null ||
    !grants.some((grant) => grant.action !== "read")
  ) {
    return null;
  }
  const step = await deps.stepDefinitionRepo.load(task.stepDefinitionId, tx);
  if (!step || step.saveOutputs.length === 0) {
    return null;
  }
  const { usageMeterRepo, domainEventDispatcher } = deps;
  if (!usageMeterRepo || !domainEventDispatcher) {
    throw new InvariantViolationError(
      "Saving a step's outputs needs the usage meter and domain events",
      "SAVE_OUTPUTS_DEPS_MISSING",
    );
  }
  try {
    const saved = await tx.transaction(
      async (savepoint) =>
        await saveStepOutputs(
          {
            kind: "taskRun",
            taskRunId: run.id,
            projectId: run.projectId,
            pipelineRunId: task.pipelineRunId,
            claimedByUserId: run.claimedByUserId,
            grants,
          },
          step.saveOutputs,
          {
            ...deps,
            usageMeterRepo,
            domainEventDispatcher,
            objectStore: deps.objectStore ?? null,
            dbExecutor: savepoint,
          },
        ),
    );
    saved.replacedObjectKeys.forEach((key) => objectsToDelete.add(key));
    return null;
  } catch (caught) {
    const error = caught instanceof Error ? caught : new Error(String(caught));
    deps.logger?.warn(
      { taskRunId: run.id, err: error },
      "A step's outputs couldn't be saved to Files; the run fails",
    );
    return saveFailed(error);
  }
};
