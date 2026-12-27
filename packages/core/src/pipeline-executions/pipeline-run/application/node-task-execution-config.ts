import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { InvariantViolationError } from "@scarn/core/lib/errors";
import type { StepDefinitionEntity } from "@scarn/core/pipeline-definitions/step-definition/domain/step-definition-entity";
import type { TaskExecutionConfigRepo } from "@scarn/core/tasks/task-execution-config/application/task-execution-config-repo";
import {
  deriveNamedEnvironmentConfig,
  type NamedEnvironmentChoice,
} from "@scarn/core/tasks/task/application/apply-environment-selection";

/**
 * The config a pipeline node's Task runs with (ADR 0039): the step's own,
 * or, when the node chooses a named environment, one derived from it that
 * runs in that environment with the node's bindings (the step's bindings
 * don't carry over), as a Task override does (ADR 0011 decision 3). The
 * choice was checked on publish; startup checks it again against the
 * version that runs, so an environment changed since fails the Task with a
 * 422 rather than the run.
 */
export const nodeTaskExecutionConfigId = async (
  {
    projectId,
    stepDefinition,
    environment,
  }: {
    projectId: UuidV7;
    stepDefinition: Pick<StepDefinitionEntity, "taskExecutionConfigId">;
    environment: NamedEnvironmentChoice | undefined;
  },
  deps: {
    taskExecutionConfigRepo: Pick<
      TaskExecutionConfigRepo,
      "load" | "findOrCreate"
    >;
  },
  tx: DbExecutor,
): Promise<UuidV7 | null> => {
  const stepConfigId = stepDefinition.taskExecutionConfigId;
  if (environment === undefined) return stepConfigId;
  const stepConfig =
    stepConfigId === null
      ? null
      : await deps.taskExecutionConfigRepo.load(stepConfigId, tx);
  if (stepConfigId !== null && stepConfig === null) {
    throw new InvariantViolationError(
      `Task execution config ${stepConfigId} not found`,
      "TASK_EXECUTION_CONFIG_NOT_FOUND",
    );
  }
  const derived = await deriveNamedEnvironmentConfig(
    { projectId, baseConfig: stepConfig, environment },
    deps,
    tx,
  );
  return derived.id;
};
