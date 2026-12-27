import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { CoreValidationError } from "@scarn/core/lib/errors";
import type { EnvironmentRepo } from "@scarn/core/pipeline-definitions/environment/application/environment-repo";
import { taskKindForStepDefinitionKind } from "@scarn/core/pipeline-definitions/step-definition/domain/build-task-instructions-from-step-definition";
import type { StepDefinitionEntity } from "@scarn/core/pipeline-definitions/step-definition/domain/step-definition-entity";
import type { PipelineDocument } from "@scarn/sdk/contracts/pipeline-document";
import type { TaskExecutionConfigEntity } from "@scarn/core/tasks/task-execution-config/domain/task-execution-config-entity";
import { environmentFitsStep } from "@scarn/core/tasks/task/domain/environment-fits-step";

export const NODE_ENVIRONMENT_NOT_FOUND = "ENVIRONMENT_NOT_FOUND";

export type CheckNodeEnvironmentDeps = {
  environmentRepo: Pick<EnvironmentRepo, "findLiveWithLatestVersionByName">;
};

export type CheckNodeEnvironmentInput = {
  projectId: UuidV7;
  nodeId: string;
  /** The node's `environment`: the named environment it runs its step in. */
  environment: { name: string; inputs?: Readonly<Record<string, string>> };
  step: Pick<StepDefinitionEntity, "key" | "kind" | "inputSchemaJson">;
  /** The step version's own config; `null` when it is the repo default. */
  stepConfig: TaskExecutionConfigEntity | null;
};

/**
 * ADR 0039: whether a pipeline node may run its step in the named
 * environment it chooses, in place of the step's own (named, inline or the
 * repo default). The chosen environment must exist and not be deleted (422
 * `ENVIRONMENT_NOT_FOUND`), and its latest version must fit the step with the
 * node's own bindings (`environmentFitsStep`: decision 4's rules and the
 * input rules, the step's bindings play no part). Returns the first problem,
 * naming the node, or `null` when it fits. Checked on publish; startup checks
 * the environment version that runs again.
 */
export const checkNodeEnvironment = async (
  {
    projectId,
    nodeId,
    environment,
    step,
    stepConfig,
  }: CheckNodeEnvironmentInput,
  deps: CheckNodeEnvironmentDeps,
  tx: DbExecutor,
): Promise<CoreValidationError | null> => {
  const where = { nodeId, stepKey: step.key, name: environment.name };
  const found = await deps.environmentRepo.findLiveWithLatestVersionByName(
    projectId,
    environment.name,
    tx,
  );
  if (!found) {
    return new CoreValidationError(
      `Node "${nodeId}" sets environment "${environment.name}", which the project doesn't have. Publish it before the pipelines that use it.`,
      NODE_ENVIRONMENT_NOT_FOUND,
      where,
    );
  }
  const problem = environmentFitsStep({
    name: environment.name,
    content: found.latestVersion.content,
    stepKind: taskKindForStepDefinitionKind(step.kind),
    stepConfig,
    bindings: environment.inputs,
    stepInputSchemaJson: step.inputSchemaJson,
  });
  if (problem === null) return null;
  return new CoreValidationError(
    `Node "${nodeId}" (step "${step.key}"): ${problem.message}`,
    problem.code,
    { ...problem.meta, ...where },
  );
};

/** The first node whose environment doesn't fit its step (`checkNodeEnvironment`). */
export const checkNodeEnvironments = async (
  projectId: UuidV7,
  document: PipelineDocument,
  stepDefinitions: readonly StepDefinitionEntity[],
  configs: readonly TaskExecutionConfigEntity[],
  deps: CheckNodeEnvironmentDeps,
  tx: DbExecutor,
): Promise<CoreValidationError | null> => {
  const stepByKey = new Map(stepDefinitions.map((step) => [step.key, step]));
  const configById = new Map(configs.map((config) => [config.id, config]));
  for (const [nodeId, node] of Object.entries(document.nodes)) {
    if (node.kind !== "step" || node.environment === undefined) continue;
    const step = stepByKey.get(node.step);
    if (step === undefined) continue;
    const problem = await checkNodeEnvironment(
      {
        projectId,
        nodeId,
        environment: node.environment,
        step,
        stepConfig:
          step.taskExecutionConfigId === null
            ? null
            : (configById.get(step.taskExecutionConfigId) ?? null),
      },
      deps,
      tx,
    );
    if (problem !== null) return problem;
  }
  return null;
};
