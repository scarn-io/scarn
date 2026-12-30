import type { EnvironmentRef } from "@scarn/core/pipeline-definitions/environment/contracts/environment-ref";
import type {
  ResolvedEnvironmentContent,
  ResolvedEnvironmentRef,
} from "@scarn/shared-core/environment";
import type { StoredEnvironmentContent } from "@scarn/core/pipeline-definitions/environment/contracts/environment-content-stored";
import type { EnvironmentRepo } from "@scarn/core/pipeline-definitions/environment/application/environment-repo";
import type { CoreValidationError } from "@scarn/core/lib/errors";
import type { TaskExecutionConfigEntity } from "@scarn/core/tasks/task-execution-config/domain/task-execution-config-entity";
import { environmentFitsStep } from "@scarn/core/tasks/task/domain/environment-fits-step";
import type { TaskRunEntity } from "../domain/task-run-entity";
import type { TaskKind } from "../contracts/task-run-terms";
import type { MachineRepo } from "@scarn/core/machines/machine/application/machine-repo";
import {
  imageRuntimeRef,
  imageRuntimeWorkerMisfit,
} from "../domain/image-runtime-cli-version";
import type { TaskRunRepo } from "./task-run-repo";

type EnvironmentDeps = {
  environmentRepo: Pick<
    EnvironmentRepo,
    "findVersionById" | "findLiveWithLatestVersionByName"
  >;
  taskRunRepo: Pick<TaskRunRepo, "pinEnvironmentVersion">;
};

/** Turns stored content into the worker payload; the shapes match field for field today. */
export const environmentContentToWorkerPayload = ({
  description,
  runtime,
  vars,
  inputsSchemaJson,
}: StoredEnvironmentContent): ResolvedEnvironmentContent => ({
  ...(description === undefined ? {} : { description }),
  ...(runtime === undefined ? {} : { runtime }),
  ...(vars === undefined ? {} : { vars }),
  ...(inputsSchemaJson === undefined ? {} : { inputsSchemaJson }),
});

/**
 * The run's environment as the worker gets it. A named environment uses the
 * version pinned on the run while it still belongs to a live environment of
 * that name; otherwise the latest version, which is then pinned so later
 * reads get the same one. A name with no live environment is `notFound`.
 */
export const resolveRunEnvironment = async (
  run: Pick<TaskRunEntity, "id" | "projectId" | "environmentVersionId">,
  environment: EnvironmentRef,
  deps: EnvironmentDeps,
): Promise<ResolvedEnvironmentRef> => {
  if (environment === null || environment.kind === "inline") {
    return environment;
  }
  const { name } = environment;
  const bound =
    environment.inputs && Object.keys(environment.inputs).length > 0
      ? { inputs: environment.inputs }
      : {};
  const pinned =
    run.environmentVersionId === null
      ? null
      : await deps.environmentRepo.findVersionById(run.environmentVersionId);
  if (
    pinned &&
    pinned.environment.name === name &&
    pinned.environment.projectId === run.projectId
  ) {
    return pinned.environment.deletedAt === null
      ? {
          kind: "named",
          name,
          version: pinned.version.version,
          content: environmentContentToWorkerPayload(pinned.version.content),
          ...bound,
        }
      : { kind: "named", name, notFound: true };
  }
  const latest = await deps.environmentRepo.findLiveWithLatestVersionByName(
    run.projectId,
    name,
  );
  if (!latest) {
    return { kind: "named", name, notFound: true };
  }
  const storedId = await deps.taskRunRepo.pinEnvironmentVersion(
    run.id,
    latest.latestVersion.id,
    run.environmentVersionId,
  );
  if (storedId !== null && storedId !== latest.latestVersion.id) {
    return resolveRunEnvironment(
      { ...run, environmentVersionId: storedId },
      environment,
      deps,
    );
  }
  return {
    kind: "named",
    name,
    version: latest.latestVersion.version,
    content: environmentContentToWorkerPayload(latest.latestVersion.content),
    ...bound,
  };
};

/**
 * Decision 4 again at startup, because an environment can change after its
 * Task is created: a named environment's resolved version must still fit
 * the step and the step's input bindings (`environmentFitsStep`). A name with no live environment is left to the worker, which
 * fails the run as not found. Returns the first problem as a 422, or
 * `null` when the run can start.
 */
export const runEnvironmentFitsStep = ({
  environment,
  stepKind,
  stepConfig,
}: {
  environment: ResolvedEnvironmentRef;
  stepKind: TaskKind;
  stepConfig: TaskExecutionConfigEntity | null;
}): CoreValidationError | null => {
  if (environment?.kind !== "named" || "notFound" in environment) return null;
  return environmentFitsStep({
    name: environment.name,
    content: environment.content,
    stepKind,
    stepConfig,
    bindings:
      stepConfig?.environment?.kind === "named"
        ? stepConfig.environment.inputs
        : undefined,
  });
};

export type RunEnvironmentWorkerDeps = {
  environmentRepo: EnvironmentDeps["environmentRepo"];
  machineRepo: Pick<MachineRepo, "findClaimingCliVersion">;
};

/**
 * Whether `run` can start with its resolved environment: it must still fit
 * the step (`runEnvironmentFitsStep`), and an image runtime needs a claiming
 * worker on a CLI release that supports it (`imageRuntimeWorkerMisfit`; the
 * claiming machine's version is only read for an image runtime). Returns the
 * first problem as a 422, or `null` when the run can start.
 */
export const runEnvironmentFitsRun = async (
  run: Pick<TaskRunEntity, "id" | "kind">,
  environment: ResolvedEnvironmentRef,
  stepConfig: TaskExecutionConfigEntity | null,
  deps: Pick<RunEnvironmentWorkerDeps, "machineRepo">,
): Promise<CoreValidationError | null> => {
  const misfit = runEnvironmentFitsStep({
    environment,
    stepKind: run.kind,
    stepConfig,
  });
  if (misfit !== null || imageRuntimeRef(environment) === null) return misfit;
  return imageRuntimeWorkerMisfit({
    environment,
    cliVersion: await deps.machineRepo.findClaimingCliVersion(run.id),
  });
};
