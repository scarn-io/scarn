import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { StepDefinitionRepo } from "@scarn/core/pipeline-definitions/step-definition/application/step-definition-repo";
import type { TaskExecutionConfigRepo } from "@scarn/core/tasks/task-execution-config/application/task-execution-config-repo";
import { stepWritesRepo } from "@scarn/core/tasks/task/application/start-task-from-step-definition";
import type { PipelineGraphVersionEntity } from "../domain/pipeline-graph-version-entity";

export type PipelineVersionWritesRepoDeps = {
  stepDefinitionRepo: Pick<StepDefinitionRepo, "loadMany">;
  taskExecutionConfigRepo: Pick<TaskExecutionConfigRepo, "load">;
};

/** Whether any step `version` pins writes to the repo (`stepWritesRepo`). */
export const pipelineVersionWritesRepo = async (
  version: Pick<PipelineGraphVersionEntity, "steps">,
  deps: PipelineVersionWritesRepoDeps,
  tx: DbExecutor,
): Promise<boolean> => {
  const steps = await deps.stepDefinitionRepo.loadMany(
    version.steps.map((step) => step.stepDefinitionId),
    tx,
  );
  for (const step of steps) {
    if (await stepWritesRepo(step, deps, tx)) return true;
  }
  return false;
};
