import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { createUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { AnyJsonObject } from "@scarn/core/common/contracts/json";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import type { StepDefinitionEntity } from "@scarn/core/pipeline-definitions/step-definition/domain/step-definition-entity";
import { PipelineGraphEntity } from "@scarn/core/pipeline-definitions/pipeline-graph/domain/pipeline-graph-entity";
import { PipelineGraphVersionEntity } from "@scarn/core/pipeline-definitions/pipeline-graph/domain/pipeline-graph-version-entity";
import { CURRENT_PIPELINE_GRAPH_VERSION_SCHEMA_VERSION } from "@scarn/core/pipeline-definitions/pipeline-graph/contracts/pipeline-graph-version-stored";
import { preparePipelineVersion } from "@scarn/core/pipeline-definitions/pipeline-graph/application/publish-pipeline-graph-version";
import {
  lockOrCreateAutomation,
  prepareAutomationVersion,
} from "@scarn/core/pipeline-definitions/automation/application/publish-automation";
import { AutomationVersionEntity } from "@scarn/core/pipeline-definitions/automation/domain/automation-version-entity";
import {
  saveBuilderDraftsInputSchema,
  type SaveBuilderDraftsInput,
  type SaveBuilderDraftsResult,
} from "../contracts/builder-bundle-contracts";
import { BuilderBundleWorkItemAutomationError } from "../domain/builder-bundle-conflict-error";
import { versionAuthorId } from "../domain/version-origin";
import { draftBuildHash } from "../domain/build-hash";
import { lockBuilderSession } from "./builder-session";
import type { BuilderDraftRecord } from "./builder-draft-repo";
import {
  checkBase,
  draftStep,
  type BuilderBundle,
  type BuilderDraftTarget,
  type DraftedStep,
  type SaveBuilderDraftsDeps,
} from "./draft-builder-step";

export type { BuilderBundle, BuilderDraftTarget, SaveBuilderDraftsDeps };

type DraftedDocument = NonNullable<SaveBuilderDraftsResult["pipeline"]>;

const stringField = (document: AnyJsonObject, field: string) => {
  const value = document[field];
  return typeof value === "string" && value.trim() !== "" ? value : "";
};

/**
 * The session's latest version of a pipeline or automation already holds
 * this content: a draft on the same `base`, or the active version itself
 * once Save made it so.
 */
const isSameDraft = (
  latest: {
    id: UuidV7;
    status: "draft" | "active";
    baseVersion: number | null;
    contentHash: string;
  },
  activeId: UuidV7 | undefined,
  base: number | null,
  contentHash: string,
): boolean =>
  latest.contentHash === contentHash &&
  (latest.status === "draft"
    ? latest.baseVersion === base
    : latest.id === activeId);

/**
 * Stores the pipeline document as a draft version of the session, pinning
 * the bundle's steps, unless the session's latest draft of it has the same
 * content and `base`. Content the same as the active version is stored too,
 * with that version as its `base`: it is what Save should leave in place
 * of an earlier draft. A new key's pipeline is created with no active
 * version, which keeps it out of every live list.
 */
const draftPipeline = async (
  target: BuilderDraftTarget,
  { base, document }: { base: number | null; document: AnyJsonObject },
  steps: readonly StepDefinitionEntity[],
  deps: SaveBuilderDraftsDeps,
  tx: DbExecutor,
): Promise<{
  drafted: DraftedDocument;
  version: PipelineGraphVersionEntity;
  warnings: string[];
}> => {
  const key = stringField(document, "key");
  const now = deps.timeProvider.now();
  const found = key
    ? await deps.pipelineGraphRepo.findHandleByKey(target.projectId, key, tx)
    : null;
  const existing =
    found && !found.isArchived
      ? await deps.pipelineGraphRepo.lockHandle(found.id, tx)
      : null;
  const handle =
    existing ??
    PipelineGraphEntity.create({
      projectId: target.projectId,
      key,
      name: stringField(document, "title") || key,
      currentVersionId: null,
      createdAt: now,
      updatedAt: now,
    });
  const prepared = await preparePipelineVersion(
    handle,
    document,
    deps,
    tx,
    steps,
  );
  if (!prepared.ok) throw prepared.error;
  const { contentHash, warnings } = prepared.value;
  const active = existing
    ? await deps.pipelineGraphVersionRepo.loadLatestActiveByGraphId(
        existing.id,
        tx,
      )
    : null;
  const sameAsActive = active?.contentHash === contentHash;
  checkBase("pipeline", key, base, active?.version ?? null, sameAsActive);
  const storedBase = sameAsActive ? active.version : base;
  const result = (version: PipelineGraphVersionEntity, saved: boolean) => ({
    drafted: {
      id: handle.id,
      key: handle.key,
      versionId: version.id,
      version: version.version,
      status: version.status,
      base: storedBase,
      saved,
    },
    version,
    warnings,
  });
  const latest = existing
    ? await deps.builderDraftRepo.findLatestPipelineVersion(
        target.sessionId,
        tx,
        existing.id,
      )
    : null;
  if (latest && isSameDraft(latest, active?.id, storedBase, contentHash)) {
    return result(latest, false);
  }
  if (!existing) {
    await deps.pipelineGraphRepo.insertHandle(handle, tx);
  }
  const latestNumber =
    await deps.pipelineGraphVersionRepo.loadLatestVersionNumber(handle.id, tx);
  const version = await deps.pipelineGraphVersionRepo.insert(
    PipelineGraphVersionEntity.create({
      pipelineGraphId: handle.id,
      version: latestNumber + 1,
      definitionJson: prepared.value.document,
      schemaVersion: CURRENT_PIPELINE_GRAPH_VERSION_SCHEMA_VERSION,
      contentHash,
      steps: prepared.value.steps,
      status: "draft",
      builderSessionId: target.sessionId,
      savedByTaskRunId: target.savedByTaskRunId,
      baseVersion: storedBase,
      origin: target.origin ?? "builder",
      createdByUserId: target.createdByUserId,
      createdAt: now,
    }),
    tx,
  );
  return result(version, true);
};

/**
 * Stores the automation document as a draft version of the session,
 * validated against the bundle's steps and pipeline, as `draftPipeline`
 * does. Save enables it, so it must be a project automation.
 */
const draftAutomation = async (
  target: BuilderDraftTarget,
  { base, document }: { base: number | null; document: AnyJsonObject },
  steps: readonly StepDefinitionEntity[],
  pipeline: PipelineGraphVersionEntity | null,
  deps: SaveBuilderDraftsDeps,
  tx: DbExecutor,
): Promise<{
  drafted: DraftedDocument;
  version: AutomationVersionEntity;
  warnings: string[];
}> => {
  const key = stringField(document, "key");
  const prepared = await prepareAutomationVersion(
    target.projectId,
    key,
    document,
    deps,
    tx,
    {
      steps,
      pipelines: pipeline
        ? new Map([[pipeline.definitionJson.key, pipeline]])
        : undefined,
    },
  );
  if (!prepared.ok) throw prepared.error;
  const { contentHash, warnings } = prepared.value;
  const existing = await deps.automationRepo.lockByKey(
    target.projectId,
    key,
    tx,
  );
  if (
    prepared.value.document.scope !== "project" ||
    (existing && existing.scope !== "project")
  ) {
    throw new BuilderBundleWorkItemAutomationError(key);
  }
  const active = existing
    ? await deps.automationRepo.loadLatestActiveVersion(existing.id, tx)
    : null;
  const sameAsActive = active?.contentHash === contentHash;
  checkBase("automation", key, base, active?.version ?? null, sameAsActive);
  const storedBase = sameAsActive ? active.version : base;
  const result = (
    automationId: UuidV7,
    version: AutomationVersionEntity,
    saved: boolean,
  ) => ({
    drafted: {
      id: automationId,
      key,
      versionId: version.id,
      version: version.version,
      status: version.status,
      base: storedBase,
      saved,
    },
    version,
    warnings,
  });
  const latest = existing
    ? await deps.builderDraftRepo.findLatestAutomationVersion(
        target.sessionId,
        tx,
        existing.id,
      )
    : null;
  if (
    existing &&
    latest &&
    isSameDraft(latest, active?.id, storedBase, contentHash)
  ) {
    return result(existing.id, latest, false);
  }
  const automation =
    existing ??
    (await lockOrCreateAutomation(
      target.projectId,
      prepared.value.document,
      deps,
      tx,
    ));
  const latestNumber = await deps.automationRepo.loadLatestVersionNumber(
    automation.id,
    tx,
  );
  const version = await deps.automationRepo.insertVersion(
    AutomationVersionEntity.create({
      automationId: automation.id,
      version: latestNumber + 1,
      document: prepared.value.document,
      schemaVersion: prepared.value.document.schemaVersion,
      contentHash,
      publishedAt: deps.timeProvider.now(),
      status: "draft",
      builderSessionId: target.sessionId,
      savedByTaskRunId: target.savedByTaskRunId,
      baseVersion: storedBase,
      origin: target.origin ?? "builder",
      createdByUserId: target.createdByUserId,
    }),
    tx,
  );
  return result(automation.id, version, true);
};

/** The versions a draft holds; two drafts holding the same ones are the same draft. */
const draftIdentity = (
  draft: Pick<BuilderDraftRecord, "steps" | "pipeline" | "automation">,
): string =>
  JSON.stringify([
    draft.steps
      .map((step) => `${step.key}:${step.stepDefinitionId}`)
      .sort(),
    draft.pipeline?.versionId ?? null,
    draft.automation?.versionId ?? null,
  ]);

/**
 * Records the bundle just saved as the session's next draft (ADR 0029
 * decision 21), unless it holds the same versions as the latest one, and
 * returns the draft that holds them.
 */
const recordDraft = async (
  target: BuilderDraftTarget,
  saved: SaveBuilderDraftsResult,
  deps: SaveBuilderDraftsDeps,
  tx: DbExecutor,
): Promise<BuilderDraftRecord> => {
  const refs = {
    steps: saved.steps.map((step) => ({
      key: step.key,
      stepDefinitionId: step.id,
      base: step.base,
    })),
    pipeline: saved.pipeline
      ? { versionId: saved.pipeline.versionId, base: saved.pipeline.base }
      : null,
    automation: saved.automation
      ? { versionId: saved.automation.versionId, base: saved.automation.base }
      : null,
  };
  const latest = await deps.builderDraftRepo.findLatestDraft(
    target.sessionId,
    tx,
  );
  if (latest && draftIdentity(latest) === draftIdentity(refs)) {
    return latest;
  }
  const draft: BuilderDraftRecord = {
    id: createUuidV7(),
    builderSessionId: target.sessionId,
    number: (latest?.number ?? 0) + 1,
    savedByTaskRunId: target.savedByTaskRunId,
    savedAt: null,
    createdAt: deps.timeProvider.now(),
    ...refs,
  };
  await deps.builderDraftRepo.insertDraft(draft, tx);
  return draft;
};

/** What saving a bundle stored, the draft holding it and that draft's build hash. */
export type DraftedBundle = {
  result: SaveBuilderDraftsResult;
  draft: BuilderDraftRecord;
  buildHash: string;
};

/**
 * Saves `bundle` as the session's draft versions inside `tx`, after the
 * caller has checked permissions and the session: steps first, then the
 * pipeline pinning them, then the automation, validated as Save will, and
 * records the bundle as the session's next draft. Same content saves once.
 * Returns the draft that holds it with its build hash. Throws
 * `BuilderBundleConflictError`, `BuilderBundleStaleBaseError`,
 * `BuilderBundleWorkItemAutomationError` or a validation error, with the
 * caller's transaction to roll back.
 */
export const draftBundleInTx = async (
  target: BuilderDraftTarget,
  bundle: BuilderBundle,
  deps: SaveBuilderDraftsDeps,
  tx: DbExecutor,
): Promise<DraftedBundle> => {
  const sessionSteps = new Map(
    (await deps.builderDraftRepo.listLatestSteps(target.sessionId, tx)).map(
      (step) => [step.key, step] as const,
    ),
  );
  const steps: { drafted: DraftedStep; entity: StepDefinitionEntity }[] = [];
  for (const step of bundle.steps) {
    steps.push(await draftStep(target, step, sessionSteps, deps, tx));
  }
  const entities = steps.map((step) => step.entity);
  const pipeline = bundle.pipeline
    ? await draftPipeline(target, bundle.pipeline, entities, deps, tx)
    : null;
  const automation = bundle.automation
    ? await draftAutomation(
        target,
        bundle.automation,
        entities,
        pipeline?.version ?? null,
        deps,
        tx,
      )
    : null;
  const saved = {
    steps: steps.map((step) => step.drafted),
    pipeline: pipeline?.drafted ?? null,
    automation: automation?.drafted ?? null,
    warnings: [...(pipeline?.warnings ?? []), ...(automation?.warnings ?? [])],
  };
  const draft = await recordDraft(target, saved, deps, tx);
  return {
    result: saved,
    draft,
    buildHash: draftBuildHash({
      steps: entities,
      pipeline: pipeline?.version ?? null,
      automation: automation?.version ?? null,
    }),
  };
};

/** {@link draftBundleInTx}, returning what it stored. */
export const saveBuilderDraftsInTx = async (
  target: BuilderDraftTarget,
  bundle: BuilderBundle,
  deps: SaveBuilderDraftsDeps,
  tx: DbExecutor,
): Promise<SaveBuilderDraftsResult> =>
  (await draftBundleInTx(target, bundle, deps, tx)).result;

/**
 * `POST /projects/:projectId/builder/sessions/:sessionId/drafts`: saves a
 * builder bundle as the session's draft versions in one transaction (ADR
 * 0029 decision 5). Nothing runs until the session is saved. Needs
 * `pipelines:write`; a session that isn't a designer chat of the project is
 * not found.
 */
export const saveBuilderDrafts = async (
  input: SaveBuilderDraftsInput,
  {
    userAuthz,
    dbExecutor,
    ...deps
  }: SaveBuilderDraftsDeps & {
    userAuthz: UserAuthorizationService;
    dbExecutor?: DbExecutor | undefined;
  },
): Promise<SaveBuilderDraftsResult> => {
  const { projectId, sessionId, savedByTaskRunId, ...bundle } =
    saveBuilderDraftsInputSchema.parse(input);
  await userAuthz.requireProjectPermission({
    projectId,
    permission: "pipelines:write",
    dbExecutor,
  });
  const run = async (tx: DbExecutor) => {
    await lockBuilderSession(projectId, sessionId, deps, tx);
    return await saveBuilderDraftsInTx(
      {
        projectId,
        sessionId,
        savedByTaskRunId: savedByTaskRunId ?? null,
        createdByUserId: versionAuthorId(userAuthz.actorId),
      },
      bundle,
      deps,
      tx,
    );
  };
  return dbExecutor
    ? await dbExecutor.transaction(run)
    : await getDb().transaction(run);
};
