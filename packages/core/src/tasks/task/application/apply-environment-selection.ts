import type { StoredEnvironmentContent } from "@scarn/core/pipeline-definitions/environment/contracts/environment-content-stored";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { CoreValidationError } from "@scarn/core/lib/errors";
import { Result } from "@scarn/core/lib/result";
import type { EnvironmentRepo } from "@scarn/core/pipeline-definitions/environment/application/environment-repo";
import type { TaskExecutionConfigRepo } from "@scarn/core/tasks/task-execution-config/application/task-execution-config-repo";
import { TaskExecutionConfigEntity } from "@scarn/core/tasks/task-execution-config/domain/task-execution-config-entity";
import type { TaskKind } from "@scarn/core/tasks/task-run/contracts/task-run-terms";
import { environmentFitsStep } from "../domain/environment-fits-step";

export type ApplyEnvironmentSelectionDeps = {
  environmentRepo: Pick<EnvironmentRepo, "findLiveWithLatestVersionByName">;
  taskExecutionConfigRepo: Pick<TaskExecutionConfigRepo, "findOrCreate">;
};

export type ApplyEnvironmentSelectionInput = {
  projectId: UuidV7;
  /**
   * The step's config, or a prompt Task's (`promptTaskExecutionConfig`);
   * `null` when it is the repo default.
   */
  baseConfig: TaskExecutionConfigEntity | null;
  stepKind: TaskKind;
  override: NamedEnvironmentChoice | null;
};

/** A named environment chosen for a Task, with its input bindings. */
export type NamedEnvironmentChoice = {
  name: string;
  inputs?: Readonly<Record<string, string>> | undefined;
};

export type AppliedEnvironmentSelection = {
  taskExecutionConfigId: UuidV7 | null;
};

const environmentNotFound = (name: string) =>
  new CoreValidationError(
    `Environment "${name}" not found`,
    "ENVIRONMENT_NOT_FOUND",
    { name },
  );

const loadEnvironmentContent = async (
  projectId: UuidV7,
  name: string,
  deps: ApplyEnvironmentSelectionDeps,
  tx: DbExecutor,
): Promise<StoredEnvironmentContent | null> => {
  const found = await deps.environmentRepo.findLiveWithLatestVersionByName(
    projectId,
    name,
    tx,
  );
  return found?.latestVersion.content ?? null;
};

/**
 * Applies the environment override a person chose for a new standalone
 * Task (decisions 2–4). With no override the Task keeps `baseConfig`. An
 * override names a live named environment that must fit the step
 * with the override's own `inputs` (`environmentFitsStep`; one with a
 * required input the override doesn't bind is a 422
 * `ENVIRONMENT_INPUT_MISSING`, the step's bindings don't carry over); the Task then gets a config derived from
 * `baseConfig` (or the repo default) that runs in it, shared with every
 * Task with the same content. The step's own environment may be named,
 * inline or the repo default. Call inside the transaction that creates the
 * Task.
 */
export const applyEnvironmentSelection = async (
  input: ApplyEnvironmentSelectionInput,
  deps: ApplyEnvironmentSelectionDeps,
  tx: DbExecutor,
): Promise<Result<AppliedEnvironmentSelection, CoreValidationError>> => {
  const { projectId, baseConfig, stepKind, override } = input;

  if (override === null) {
    return Result.ok({ taskExecutionConfigId: baseConfig?.id ?? null });
  }

  const content = await loadEnvironmentContent(
    projectId,
    override.name,
    deps,
    tx,
  );
  if (content === null) return Result.err(environmentNotFound(override.name));
  const misfit = environmentFitsStep({
    name: override.name,
    content,
    stepKind,
    stepConfig: baseConfig,
    bindings: override.inputs,
  });
  if (misfit !== null) return Result.err(misfit);

  const derived = await deriveNamedEnvironmentConfig(
    { projectId, baseConfig, environment: override },
    deps,
    tx,
  );
  return Result.ok({ taskExecutionConfigId: derived.id });
};

/**
 * The config a Task runs with in the named `environment` instead of
 * `baseConfig`'s (or the repo default's): `baseConfig` with its environment,
 * and that environment's bindings, replaced by `environment` and its
 * `inputs`. Shared with every Task with the same content. Does no checks;
 * `applyEnvironmentSelection` checks first, a pipeline node's environment
 * was checked on publish and is checked again at startup.
 */
export const deriveNamedEnvironmentConfig = async (
  {
    projectId,
    baseConfig,
    environment,
  }: {
    projectId: UuidV7;
    baseConfig: TaskExecutionConfigEntity | null;
    environment: NamedEnvironmentChoice;
  },
  deps: Pick<ApplyEnvironmentSelectionDeps, "taskExecutionConfigRepo">,
  tx: DbExecutor,
): Promise<TaskExecutionConfigEntity> =>
  await deps.taskExecutionConfigRepo.findOrCreate(
    (
      baseConfig ??
      TaskExecutionConfigEntity.create({
        projectId,
        content: {
          environment: null,
          git: null,
          mcp: null,
          healthChecks: null,
        },
      })
    ).withNamedEnvironment(environment.name, environment.inputs),
    tx,
  );
