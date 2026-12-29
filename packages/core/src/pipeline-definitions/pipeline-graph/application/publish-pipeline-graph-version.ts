import { createHash } from "node:crypto";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  CoreValidationError,
  ResourceNotFoundError,
} from "@scarn/core/lib/errors";
import { Result } from "@scarn/core/lib/result";
import { canonicalJson } from "@scarn/core/lib/canonical-json";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { AnyJsonObject } from "@scarn/core/common/contracts/json";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import type { SetupRepo } from "@scarn/core/pipeline-definitions/setup/application/setup-repo";
import {
  assertDirectWriteAllowed,
  takeOverSetupKey,
  takesOverSetupKeys,
} from "@scarn/core/pipeline-definitions/setup/application/take-over-setup-key";
import type { StepDefinitionRepo } from "@scarn/core/pipeline-definitions/step-definition/application/step-definition-repo";
import type { StepDefinitionEntity } from "@scarn/core/pipeline-definitions/step-definition/domain/step-definition-entity";
import type { TaskExecutionConfigRepo } from "@scarn/core/tasks/task-execution-config/application/task-execution-config-repo";
import {
  pipelineDocumentSchema,
  stepHasSideEffects,
  type PipelineDocument,
  type StepCatalog,
} from "@scarn/shared-core/pipelines";
import {
  formatValidationError,
  validatePipeline,
} from "@scarn/shared-core/pipelines";
import {
  publishPipelineVersionInputSchema,
  type PublishPipelineVersionInput,
  type PublishPipelineVersionResult,
} from "../contracts/pipeline-graph-contracts";
import { CURRENT_PIPELINE_GRAPH_VERSION_SCHEMA_VERSION } from "../contracts/pipeline-graph-version-stored";
import type { PipelineGraphEntity } from "../domain/pipeline-graph-entity";
import {
  PipelineGraphVersionEntity,
  type PinnedStep,
} from "../domain/pipeline-graph-version-entity";
import {
  actorProvenance,
  versionProvenance,
  type VersionOriginInput,
  type VersionProvenanceInput,
} from "@scarn/core/pipeline-definitions/builder/domain/version-origin";
import {
  checkNodeEnvironments,
  type CheckNodeEnvironmentDeps,
} from "./check-node-environment";
import type { PipelineGraphRepo } from "./pipeline-graph-repo";
import type { PipelineGraphVersionRepo } from "./pipeline-graph-version-repo";
import {
  pipelineGraphEntityToContract,
  pipelineGraphVersionEntityToContract,
} from "./pipeline-graph-contract-mapper";

export type PublishPipelineGraphVersionDeps = {
  pipelineGraphRepo: PipelineGraphRepo;
  pipelineGraphVersionRepo: PipelineGraphVersionRepo;
  stepDefinitionRepo: StepDefinitionRepo;
  taskExecutionConfigRepo: Pick<TaskExecutionConfigRepo, "loadMany">;
  environmentRepo: CheckNodeEnvironmentDeps["environmentRepo"];
  timeProvider: TimeProvider;
};

const stepKeysOf = (document: AnyJsonObject): string[] => {
  const parsed = pipelineDocumentSchema.safeParse(document);
  if (!parsed.success) {
    return [];
  }
  const keys = Object.values(parsed.data.nodes).flatMap((node) =>
    node.kind === "step" ? [node.step] : [],
  );
  return [...new Set(keys)];
};

/**
 * A node's `maxTurns` overrides its step's `turns.max`, so it needs a step
 * with turns (`maxTurns` set); on a default-mode step it's refused.
 */
const nodeMaxTurnsWithoutTurns = (
  document: PipelineDocument,
  stepDefinitions: readonly { key: string; maxTurns: number | null }[],
): CoreValidationError | null => {
  const byKey = new Map(stepDefinitions.map((step) => [step.key, step]));
  for (const [id, node] of Object.entries(document.nodes)) {
    if (node.kind !== "step" || node.maxTurns === undefined) continue;
    if (byKey.get(node.step)?.maxTurns != null) continue;
    return new CoreValidationError(
      `Node "${id}" sets maxTurns, but step "${node.step}" has no turns. Only a step with turns pauses, so only its max can be overridden.`,
      "NODE_MAX_TURNS_NEEDS_TURNS",
      { nodeId: id, stepKey: node.step },
    );
  }
  return null;
};

/** sha256 of the canonical document plus the pinned step versions. */
export const hashPipelineVersion = (
  document: PipelineDocument,
  steps: readonly PinnedStep[],
): string =>
  createHash("sha256")
    .update(
      canonicalJson({
        document,
        steps: [...steps]
          .sort((left, right) => left.stepKey.localeCompare(right.stepKey))
          .map((step) => ({
            stepKey: step.stepKey,
            stepDefinitionId: step.stepDefinitionId,
          })),
      }),
    )
    .digest("hex");

/** A pipeline document ready to store as a version of its pipeline. */
export type PreparedPipelineVersion = {
  document: PipelineDocument;
  steps: PinnedStep[];
  contentHash: string;
  warnings: string[];
};

/**
 * Validates `document` against the latest active version of every step it
 * uses, or the version in `stepOverrides` for its key (a builder draft's
 * own steps, ADR 0029), and works out the step versions it pins and its
 * content hash. Writes nothing.
 */
export const preparePipelineVersion = async (
  handle: PipelineGraphEntity,
  document: AnyJsonObject,
  deps: Pick<
    PublishPipelineGraphVersionDeps,
    "taskExecutionConfigRepo" | "environmentRepo"
  > & {
    stepDefinitionRepo: Pick<StepDefinitionRepo, "listLatestActiveByKeys">;
  },
  tx: DbExecutor,
  stepOverrides: readonly StepDefinitionEntity[] = [],
): Promise<Result<PreparedPipelineVersion, CoreValidationError>> => {
  const keys = stepKeysOf(document);
  const overridden = stepOverrides.filter((step) => keys.includes(step.key));
  const stepDefinitions = [
    ...overridden,
    ...(await deps.stepDefinitionRepo.listLatestActiveByKeys(
      handle.projectId,
      keys.filter((key) => !overridden.some((step) => step.key === key)),
      tx,
    )),
  ];
  const configs = await deps.taskExecutionConfigRepo.loadMany(
    stepDefinitions.flatMap((step) =>
      step.taskExecutionConfigId === null ? [] : [step.taskExecutionConfigId],
    ),
    tx,
  );
  const gitById = new Map(configs.map((config) => [config.id, config.git]));
  const catalog: StepCatalog = Object.fromEntries(
    stepDefinitions.map((step) => [
      step.key,
      {
        inputSchema: step.inputSchemaJson,
        resultSchema: step.resultSchemaJson,
        errors: step.errors,
        sideEffects: stepHasSideEffects({
          grants: step.grants,
          repo:
            step.taskExecutionConfigId === null
              ? null
              : gitById.get(step.taskExecutionConfigId),
        }),
      },
    ]),
  );

  const validation = validatePipeline(document, catalog);
  if (!validation.ok) {
    return Result.err(
      new CoreValidationError(
        `Pipeline document is invalid:\n${validation.errors.map(formatValidationError).join("\n")}`,
        "PIPELINE_DOCUMENT_INVALID",
        { errors: validation.errors },
      ),
    );
  }
  const validDocument = validation.document;
  const warnings = validation.warnings.map(formatValidationError);
  if (validDocument.key !== handle.key) {
    return Result.err(
      new CoreValidationError(
        `Pipeline document key '${validDocument.key}' does not match pipeline '${handle.key}'`,
        "PIPELINE_DOCUMENT_KEY_MISMATCH",
      ),
    );
  }

  const maxTurnsRefusal = nodeMaxTurnsWithoutTurns(
    validDocument,
    stepDefinitions,
  );
  if (maxTurnsRefusal !== null) return Result.err(maxTurnsRefusal);
  const environmentProblem = await checkNodeEnvironments(
    handle.projectId,
    validDocument,
    stepDefinitions,
    configs,
    deps,
    tx,
  );
  if (environmentProblem !== null) return Result.err(environmentProblem);

  const steps: PinnedStep[] = stepDefinitions.map((step) => ({
    stepKey: step.key,
    stepDefinitionId: step.id,
  }));
  return Result.ok({
    document: validDocument,
    steps,
    contentHash: hashPipelineVersion(validDocument, steps),
    warnings,
  });
};

/**
 * Validates `document` (`preparePipelineVersion`), pins the latest active
 * step versions, and stores it as the pipeline's next version, which
 * becomes the active one. When the content hash matches the latest
 * version, nothing is written and that version is returned. Must run inside
 * the caller's transaction.
 */
export const publishPipelineGraphVersion = async (
  handle: PipelineGraphEntity,
  document: AnyJsonObject,
  provenance: VersionProvenanceInput,
  deps: PublishPipelineGraphVersionDeps,
  tx: DbExecutor,
): Promise<
  Result<
    {
      published: boolean;
      handle: PipelineGraphEntity;
      version: PipelineGraphVersionEntity;
      warnings: string[];
    },
    CoreValidationError
  >
> => {
  const prepared = await preparePipelineVersion(handle, document, deps, tx);
  if (!prepared.ok) return prepared;
  const {
    document: validDocument,
    steps,
    contentHash,
    warnings,
  } = prepared.value;
  const latest = await deps.pipelineGraphVersionRepo.loadLatestActiveByGraphId(
    handle.id,
    tx,
  );
  if (latest?.contentHash === contentHash) {
    return Result.ok({ published: false, handle, version: latest, warnings });
  }

  const now = deps.timeProvider.now();
  const latestNumber =
    await deps.pipelineGraphVersionRepo.loadLatestVersionNumber(handle.id, tx);
  const version = await deps.pipelineGraphVersionRepo.insert(
    PipelineGraphVersionEntity.create({
      pipelineGraphId: handle.id,
      version: latestNumber + 1,
      definitionJson: validDocument,
      schemaVersion: CURRENT_PIPELINE_GRAPH_VERSION_SCHEMA_VERSION,
      contentHash,
      steps,
      ...versionProvenance(provenance),
      createdAt: now,
    }),
    tx,
  );
  const updatedHandle = await deps.pipelineGraphRepo.updateHandle(
    handle.withCurrentVersion(version, now),
    tx,
  );
  return Result.ok({
    published: true,
    handle: updatedHandle,
    version,
    warnings,
  });
};

/**
 * `POST /pipeline-definitions/:id/versions`: publish a document as the next
 * version. A push of a setup-owned pipeline takes it over (`takenOverFrom`,
 * setups-and-library decision 17), even when the document is unchanged;
 * any other origin is refused (409 `DEFINITION_OWNED_BY_SETUP`).
 */
export const publishPipelineVersion = async (
  input: PublishPipelineVersionInput & Pick<VersionOriginInput, "origin">,
  {
    userAuthz,
    dbExecutor,
    ...deps
  }: PublishPipelineGraphVersionDeps & {
    userAuthz: UserAuthorizationService;
    setupRepo: SetupRepo;
    dbExecutor?: DbExecutor | undefined;
  },
): Promise<
  Result<
    PublishPipelineVersionResult,
    ResourceNotFoundError | CoreValidationError
  >
> => {
  const parsed = publishPipelineVersionInputSchema.parse(input);
  const pipelineGraphId = parsed.pipelineDefinitionId;
  const run = async (
    tx: DbExecutor,
  ): Promise<
    Result<
      PublishPipelineVersionResult,
      ResourceNotFoundError | CoreValidationError
    >
  > => {
    const handle = await deps.pipelineGraphRepo.lockHandle(pipelineGraphId, tx);
    if (!handle) {
      return Result.err(
        new ResourceNotFoundError("Pipeline graph", pipelineGraphId),
      );
    }
    await userAuthz.requireProjectPermission({
      projectId: handle.projectId,
      permission: "pipelines:write",
    });
    const ref = { definitionKind: "pipeline", key: handle.key } as const;
    await assertDirectWriteAllowed(
      handle.projectId,
      ref,
      input.origin,
      deps,
      tx,
    );
    if (handle.isArchived) {
      return Result.err(
        new CoreValidationError(
          "An archived pipeline can't be published to",
          "PIPELINE_GRAPH_ARCHIVED",
        ),
      );
    }
    const outcome = await publishPipelineGraphVersion(
      handle,
      parsed.document,
      actorProvenance(input.origin, userAuthz.actorId, parsed),
      deps,
      tx,
    );
    if (!outcome.ok) {
      return outcome;
    }
    const { published, version, warnings } = outcome.value;
    let updated = outcome.value.handle;
    const takenOverFrom = takesOverSetupKeys(input.origin)
      ? await takeOverSetupKey(handle.projectId, ref, deps, tx)
      : null;
    if (updated.setupId !== null && takesOverSetupKeys(input.origin)) {
      updated = await deps.pipelineGraphRepo.updateHandle(
        updated.withSetupId(null, deps.timeProvider.now()),
        tx,
      );
    }
    const current = updated.currentVersionId
      ? await deps.pipelineGraphVersionRepo.load(updated.currentVersionId, tx)
      : null;
    return Result.ok({
      published,
      version: pipelineGraphVersionEntityToContract(version),
      pipelineDefinition: pipelineGraphEntityToContract({
        handle: updated,
        currentVersion: current,
      }),
      warnings,
      takenOverFrom,
    });
  };
  return dbExecutor
    ? await dbExecutor.transaction(run)
    : await getDb().transaction(run);
};
