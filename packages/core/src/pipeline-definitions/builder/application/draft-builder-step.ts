/**
 * A builder session's step drafts (ADR 0029), and what every draft shares:
 * the deps, where drafts go and the `base` check.
 */
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { canonicalJson } from "@scarn/core/lib/canonical-json";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { AnyJsonObject } from "@scarn/core/common/contracts/json";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { StepDefinitionRepo } from "@scarn/core/pipeline-definitions/step-definition/application/step-definition-repo";
import { StepDefinitionEntity } from "@scarn/core/pipeline-definitions/step-definition/domain/step-definition-entity";
import { createStepDefinitionInputSchema } from "@scarn/core/pipeline-definitions/step-definition/contracts/step-definition-contracts";
import {
  resolveStepDefinitionTaskExecutionConfig,
  type ResolveStepDefinitionTaskExecutionConfigDeps,
} from "@scarn/core/pipeline-definitions/step-definition/application/resolve-step-definition-task-execution-config";
import type { PublishPipelineGraphVersionDeps } from "@scarn/core/pipeline-definitions/pipeline-graph/application/publish-pipeline-graph-version";
import type { PublishAutomationDeps } from "@scarn/core/pipeline-definitions/automation/application/publish-automation";
import { assertStepConcurrencyGroupsExist } from "@scarn/core/pipeline-definitions/concurrency-group/application/sync-declared-concurrency-groups";
import type { ConcurrencyGroupRepo } from "@scarn/core/pipeline-definitions/concurrency-group/application/concurrency-group-repo";
import type {
  BuilderBundleStep,
  SaveBuilderDraftsResult,
} from "../contracts/builder-bundle-contracts";
import {
  BuilderBundleConflictError,
  BuilderBundleStaleBaseError,
  type BuilderBundlePartKind,
} from "../domain/builder-bundle-conflict-error";
import type { BuilderDraftRepo } from "./builder-draft-repo";
import type { BuilderSessionDeps } from "./builder-session";

export type SaveBuilderDraftsDeps =
  ResolveStepDefinitionTaskExecutionConfigDeps &
    PublishPipelineGraphVersionDeps &
    PublishAutomationDeps &
    BuilderSessionDeps & {
      timeProvider: TimeProvider;
      stepDefinitionRepo: StepDefinitionRepo;
      concurrencyGroupRepo: ConcurrencyGroupRepo;
      builderDraftRepo: Pick<
        BuilderDraftRepo,
        | "findLatestPipelineVersion"
        | "findLatestAutomationVersion"
        | "listLatestSteps"
        | "findLatestDraft"
        | "insertDraft"
      >;
    };

/** Where the drafts go: a builder session, and who saved them. */
export type BuilderDraftTarget = {
  projectId: UuidV7;
  sessionId: UuidV7;
  savedByTaskRunId: UuidV7 | null;
};

/** A bundle with every item's `base`, as `saveBuilderDraftsBodySchema` parses it. */
export type BuilderBundle = {
  steps: readonly BuilderBundleStep[];
  pipeline?: { base: number | null; document: AnyJsonObject } | null | undefined;
  automation?:
    | { base: number | null; document: AnyJsonObject }
    | null
    | undefined;
};

export type DraftedStep = SaveBuilderDraftsResult["steps"][number];

/** What decides a step's behaviour, so equal content compares equal. */
const stepContent = (step: StepDefinitionEntity): string => {
  const {
    id,
    createdAt,
    updatedAt,
    version,
    status,
    builderSessionId,
    savedByTaskRunId,
    baseVersion,
    ...content
  } = step.toJSON();
  void [id, createdAt, updatedAt, version, status];
  void [builderSessionId, savedByTaskRunId, baseVersion];
  return canonicalJson(content);
};

/**
 * `base` against the key's active version (ADR 0029 decision 4): creating a
 * key the project has is a conflict, unless the content is the same; editing
 * a version that is no longer the active one is stale.
 */
export const checkBase = (
  kind: BuilderBundlePartKind,
  key: string,
  base: number | null,
  active: number | null,
  sameAsActive: boolean,
): void => {
  if (base === null && active !== null && !sameAsActive) {
    throw new BuilderBundleConflictError(kind, key);
  }
  if (base !== null && base !== active) {
    throw new BuilderBundleStaleBaseError(kind, key, base, active);
  }
};

/**
 * Stores the step as a draft of the session, unless the key's active version
 * has the same content (that version is used) or the session's latest draft
 * of it is the same with the same `base` (that draft is used).
 */
export const draftStep = async (
  target: BuilderDraftTarget,
  { base, ...step }: BuilderBundleStep,
  sessionSteps: ReadonlyMap<string, StepDefinitionEntity>,
  deps: SaveBuilderDraftsDeps,
  tx: DbExecutor,
): Promise<{ drafted: DraftedStep; entity: StepDefinitionEntity }> => {
  const input = createStepDefinitionInputSchema.parse({
    ...step,
    projectId: target.projectId,
    status: "draft",
  });
  const config = await resolveStepDefinitionTaskExecutionConfig(
    input,
    deps,
    tx,
  );
  const now = deps.timeProvider.now();
  const candidate = StepDefinitionEntity.create({
    projectId: input.projectId,
    key: input.key,
    name: input.name,
    description: input.description,
    prompt: input.prompt,
    version: 1,
    kind: input.kind,
    entrypointJson: input.entrypointJson,
    toolCallJson: input.toolCallJson,
    inputSchemaJson: input.inputSchemaJson,
    resultSchemaJson: input.resultSchemaJson,
    errors: input.errors,
    retry: input.retry,
    grants: input.grants,
    maxTurns: input.maxTurns,
    concurrency: input.concurrency,
    concurrencyGroups: input.concurrencyGroups,
    logArchive: input.logs?.archive,
    grantRequests: input.grantRequests,
    taskExecutionConfigId: config?.id ?? null,
    status: "draft",
    builderSessionId: target.sessionId,
    savedByTaskRunId: target.savedByTaskRunId,
    baseVersion: base,
    createdAt: now,
    updatedAt: now,
  });
  const [active] = await deps.stepDefinitionRepo.listLatestActiveByKeys(
    target.projectId,
    [candidate.key],
    tx,
  );
  const sameAsActive =
    active !== undefined && stepContent(active) === stepContent(candidate);
  checkBase("step", candidate.key, base, active?.version ?? null, sameAsActive);
  const reuse = (entity: StepDefinitionEntity) => ({
    drafted: {
      key: entity.key,
      id: entity.id,
      version: entity.version,
      status: entity.status === "active" ? ("active" as const) : ("draft" as const),
      base,
      saved: false,
    },
    entity,
  });
  if (active && sameAsActive) {
    return reuse(active);
  }
  const latest = sessionSteps.get(candidate.key);
  if (
    latest?.status === "draft" &&
    latest.baseVersion === base &&
    stepContent(latest) === stepContent(candidate)
  ) {
    return reuse(latest);
  }
  await assertStepConcurrencyGroupsExist(
    candidate,
    deps.concurrencyGroupRepo,
    tx,
  );
  const highest = await deps.stepDefinitionRepo.loadLatestVersionNumber(
    target.projectId,
    candidate.key,
    tx,
  );
  const saved = await deps.stepDefinitionRepo.create(
    StepDefinitionEntity.rehydrate({
      ...candidate.toJSON(),
      version: highest + 1,
    }),
    tx,
  );
  return {
    drafted: {
      key: saved.key,
      id: saved.id,
      version: saved.version,
      status: "draft",
      base,
      saved: true,
    },
    entity: saved,
  };
};
