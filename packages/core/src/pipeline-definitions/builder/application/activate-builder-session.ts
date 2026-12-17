import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { PersistenceError } from "@scarn/core/lib/errors";
import type { AnalyticsPort } from "@scarn/core/lib/analytics/analytics-port";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { StepDefinitionRepo } from "@scarn/core/pipeline-definitions/step-definition/application/step-definition-repo";
import type { StepDefinitionEntity } from "@scarn/core/pipeline-definitions/step-definition/domain/step-definition-entity";
import type { ConcurrencyGroupRepo } from "@scarn/core/pipeline-definitions/concurrency-group/application/concurrency-group-repo";
import { syncStepConcurrencyGroup } from "@scarn/core/pipeline-definitions/concurrency-group/application/sync-declared-concurrency-groups";
import type { PipelineGraphRepo } from "@scarn/core/pipeline-definitions/pipeline-graph/application/pipeline-graph-repo";
import type { PipelineGraphVersionRepo } from "@scarn/core/pipeline-definitions/pipeline-graph/application/pipeline-graph-version-repo";
import type { AutomationRepo } from "@scarn/core/pipeline-definitions/automation/application/automation-repo";
import type { AutomationScheduleRepo } from "@scarn/core/pipeline-definitions/automation/application/automation-schedule-repo";
import type { AutomationEventRuleRepo } from "@scarn/core/pipeline-definitions/automation/application/automation-event-rule-repo";
import {
  checkScheduleLimit,
  syncAutomationEventRules,
  syncAutomationSchedules,
} from "@scarn/core/pipeline-definitions/automation/application/automation-schedules";
import { schedulesOf } from "@scarn/sdk/contracts/automation-document";
import type { ProjectRepo } from "@scarn/core/projects/project/application/project-repo";
import type { TaskExecutionConfigRepo } from "@scarn/core/tasks/task-execution-config/application/task-execution-config-repo";
import { enableAutomation } from "@scarn/core/pipeline-definitions/automation/application/manage-automations";
import type { SetupKeyRef, SetupRepo } from "@scarn/core/pipeline-definitions/setup/application/setup-repo";
import { assertKeysNotOwnedBySetup } from "@scarn/core/pipeline-definitions/setup/application/setup-ownership-guard";
import {
  builderSessionInputSchema,
  type BuilderSessionInput,
  type SaveBuilderSessionResult,
} from "../contracts/builder-bundle-contracts";
import {
  BuilderBundleStaleBaseError,
  BuilderBundleWorkItemAutomationError,
} from "../domain/builder-bundle-conflict-error";
import type { VersionOrigin } from "../domain/version-origin";
import type { BuilderDraftRepo } from "./builder-draft-repo";
import {
  loadBuilderSessionBundle,
  type BuilderSessionBundle,
  type BuilderSessionDeps,
} from "./builder-session";

export type SaveBuilderSessionDeps = BuilderSessionDeps & {
  builderDraftRepo: BuilderDraftRepo;
  stepDefinitionRepo: StepDefinitionRepo;
  concurrencyGroupRepo: ConcurrencyGroupRepo;
  pipelineGraphRepo: PipelineGraphRepo;
  pipelineGraphVersionRepo: PipelineGraphVersionRepo;
  automationRepo: AutomationRepo;
  automationScheduleRepo: AutomationScheduleRepo;
  automationEventRuleRepo: AutomationEventRuleRepo;
  setupRepo: SetupRepo;
  projectRepo: Pick<ProjectRepo, "loadAccess">;
  taskExecutionConfigRepo: Pick<TaskExecutionConfigRepo, "load">;
  timeProvider: TimeProvider;
  analytics: AnalyticsPort;
};

/** Save fails once a draft's `base` is no longer its key's active version. */
const checkStepBase = async (
  step: StepDefinitionEntity,
  deps: SaveBuilderSessionDeps,
  tx: DbExecutor,
) => {
  const [active] = await deps.stepDefinitionRepo.listLatestActiveByKeys(
    step.projectId,
    [step.key],
    tx,
  );
  const current = active?.version ?? null;
  if (current !== step.baseVersion) {
    throw new BuilderBundleStaleBaseError(
      "step",
      step.key,
      step.baseVersion,
      current,
    );
  }
};

/**
 * Fails with `BuilderBundleStaleBaseError` once any draft of the bundle no
 * longer builds on its key's active version, before anything else Save
 * checks: a key someone changed since the chat started is stale, whoever
 * owns it now.
 */
export const assertBuilderSessionBasesCurrent = async (
  bundle: BuilderSessionBundle,
  deps: SaveBuilderSessionDeps,
  tx: DbExecutor,
): Promise<void> => {
  for (const step of bundle.steps) {
    if (step.status === "draft") await checkStepBase(step, deps, tx);
  }
  if (bundle.pipeline?.status === "draft") {
    const handle = await deps.pipelineGraphRepo.loadHandle(
      bundle.pipeline.pipelineGraphId,
      tx,
    );
    const active = handle
      ? await deps.pipelineGraphVersionRepo.loadLatestActiveByGraphId(
          handle.id,
          tx,
        )
      : null;
    const current = active?.version ?? null;
    if (
      handle &&
      active?.contentHash !== bundle.pipeline.contentHash &&
      current !== bundle.pipeline.baseVersion
    ) {
      throw new BuilderBundleStaleBaseError(
        "pipeline",
        handle.key,
        bundle.pipeline.baseVersion,
        current,
      );
    }
  }
  if (bundle.automation?.status === "draft") {
    const [automation] = await deps.automationRepo.loadMany(
      [bundle.automation.automationId],
      tx,
    );
    const active = automation
      ? await deps.automationRepo.loadLatestActiveVersion(automation.id, tx)
      : null;
    const current = active?.version ?? null;
    if (
      automation &&
      active?.contentHash !== bundle.automation.contentHash &&
      current !== bundle.automation.baseVersion
    ) {
      throw new BuilderBundleStaleBaseError(
        "automation",
        automation.key,
        bundle.automation.baseVersion,
        current,
      );
    }
  }
};

/**
 * Within `tx`, after the caller has locked the session: makes the session's
 * latest draft active (`loadBuilderSessionBundle`) once every one's `base`
 * is still its key's active version, and records it as saved. A draft with the active version's
 * content stays a draft: there is nothing to change. Steps become active and sync their
 * concurrency groups; the pipeline's current version moves to its draft;
 * the automation's draft becomes active, its schedules and event rules sync, and it is
 * enabled with `actorId` as who enabled it. Throws, for the caller's
 * transaction to roll back, on a stale `base`, a work-item automation or a
 * schedule limit.
 *
 * Without `setupId`, a bundle touching a key a setup owns is refused (409
 * `DEFINITION_OWNED_BY_SETUP`, setups-and-library decision 19). With it,
 * the setup's own keys are allowed and everything Save makes active, the
 * pipeline and the automation become that setup's; an automation the setup
 * already owned keeps its enabled state (decision 16). With `origin`, the
 * versions it makes active record it: a library setup's Save records
 * `library:<ref>@<version>` on drafts a Restore saved as `builder`.
 */
export const saveBuilderSessionInTx = async (
  sessionId: BuilderSessionInput["sessionId"],
  actorId: UserAuthorizationService["actorId"],
  deps: SaveBuilderSessionDeps,
  tx: DbExecutor,
  {
    setupId = null,
    origin = null,
  }: { setupId?: UuidV7 | null; origin?: VersionOrigin | null } = {},
): Promise<SaveBuilderSessionResult & { createdPipelineId: string | null }> => {
  const bundle = await loadBuilderSessionBundle(
    builderSessionInputSchema.shape.sessionId.parse(sessionId),
    deps,
    tx,
  );
  const draftSteps = bundle.steps.filter((step) => step.status === "draft");
  for (const step of draftSteps) {
    await checkStepBase(step, deps, tx);
  }
  const handle = bundle.pipeline
    ? await deps.pipelineGraphRepo.lockHandle(bundle.pipeline.pipelineGraphId, tx)
    : null;
  if (bundle.pipeline && !handle) {
    throw new PersistenceError(
      `Pipeline ${bundle.pipeline.pipelineGraphId} of version ${bundle.pipeline.id} is missing`,
    );
  }
  const activePipeline =
    handle && bundle.pipeline?.status === "draft"
      ? await deps.pipelineGraphVersionRepo.loadLatestActiveByGraphId(
          handle.id,
          tx,
        )
      : null;
  const pipelineDraft =
    bundle.pipeline?.status === "draft" &&
    bundle.pipeline.contentHash !== activePipeline?.contentHash
      ? bundle.pipeline
      : null;
  if (pipelineDraft && handle) {
    const current = activePipeline?.version ?? null;
    if (current !== pipelineDraft.baseVersion) {
      throw new BuilderBundleStaleBaseError(
        "pipeline",
        handle.key,
        pipelineDraft.baseVersion,
        current,
      );
    }
  }
  const [automation] = bundle.automation
    ? await deps.automationRepo.loadMany([bundle.automation.automationId], tx)
    : [];
  let locked = automation
    ? await deps.automationRepo.lockByKey(
        automation.projectId,
        automation.key,
        tx,
      )
    : null;
  if (bundle.automation && !locked) {
    throw new PersistenceError(
      `Automation ${bundle.automation.automationId} of version ${bundle.automation.id} is missing`,
    );
  }
  if (locked && locked.scope !== "project") {
    throw new BuilderBundleWorkItemAutomationError(locked.key);
  }
  const keys: SetupKeyRef[] = [
    ...bundle.steps.map((step) => ({
      definitionKind: "step" as const,
      key: step.key,
    })),
    ...(handle ? [{ definitionKind: "pipeline" as const, key: handle.key }] : []),
    ...(locked
      ? [{ definitionKind: "automation" as const, key: locked.key }]
      : []),
  ];
  const projectId = handle?.projectId ?? locked?.projectId ?? bundle.steps[0]?.projectId;
  if (projectId) {
    await assertKeysNotOwnedBySetup(projectId, keys, deps, tx, {
      allowSetupId: setupId,
    });
  }
  const activeAutomation =
    locked && bundle.automation?.status === "draft"
      ? await deps.automationRepo.loadLatestActiveVersion(locked.id, tx)
      : null;
  const automationDraft =
    bundle.automation?.status === "draft" &&
    bundle.automation.contentHash !== activeAutomation?.contentHash
      ? bundle.automation
      : null;
  if (automationDraft && locked) {
    const current = activeAutomation?.version ?? null;
    if (current !== automationDraft.baseVersion) {
      throw new BuilderBundleStaleBaseError(
        "automation",
        locked.key,
        automationDraft.baseVersion,
        current,
      );
    }
  }

  await deps.builderDraftRepo.activate(
    {
      stepIds: draftSteps.map((step) => step.id),
      pipelineVersionIds: pipelineDraft ? [pipelineDraft.id] : [],
      automationVersionIds: automationDraft ? [automationDraft.id] : [],
    },
    tx,
    { setupId, origin },
  );
  const now = deps.timeProvider.now();
  if (bundle.draftId) {
    await deps.builderDraftRepo.markDraftSaved(bundle.draftId, now, tx);
  }
  for (const step of draftSteps) {
    await syncStepConcurrencyGroup(step, now, deps, tx);
  }

  let createdPipelineId: string | null = null;
  if (pipelineDraft && handle) {
    const activated = await deps.pipelineGraphVersionRepo.load(
      pipelineDraft.id,
      tx,
    );
    if (!activated) {
      throw new PersistenceError(
        `Pipeline version ${pipelineDraft.id} is missing after activating it`,
      );
    }
    if (handle.currentVersionId === null) {
      createdPipelineId = handle.id;
    }
    await deps.pipelineGraphRepo.updateHandle(
      handle.withCurrentVersion(activated, now),
      tx,
    );
  }
  if (handle && setupId !== null && handle.setupId !== setupId) {
    const current = await deps.pipelineGraphRepo.lockHandle(handle.id, tx);
    if (current) {
      await deps.pipelineGraphRepo.updateHandle(
        current.withSetupId(setupId, now),
        tx,
      );
    }
  }

  const keepEnabledState = setupId !== null && locked?.setupId === setupId;
  if (locked && setupId !== null && locked.setupId !== setupId) {
    locked = await deps.automationRepo.update(
      locked.withSetupId(setupId, now),
      tx,
    );
  }
  let enabled = locked?.enabled ?? false;
  if (locked && !locked.enabled && !automationDraft && !keepEnabledState) {
    const outcome = await enableAutomation(locked, actorId, deps, tx);
    if (!outcome.ok) throw outcome.error;
    enabled = outcome.value.enabled;
  }
  if (automationDraft && locked) {
    if (locked.enabled) {
      const overLimit = await checkScheduleLimit(
        locked,
        schedulesOf(automationDraft.document).length,
        deps.automationScheduleRepo,
        tx,
      );
      if (overLimit) throw overLimit;
    }
    await syncAutomationSchedules(locked, automationDraft.document, now, deps, tx);
    await syncAutomationEventRules(locked, automationDraft.document, now, deps, tx);
    const titled = await deps.automationRepo.update(
      locked.withTitle(automationDraft.document.title ?? null, now),
      tx,
    );
    if (!titled.enabled && !keepEnabledState) {
      const outcome = await enableAutomation(titled, actorId, deps, tx);
      if (!outcome.ok) throw outcome.error;
      enabled = outcome.value.enabled;
    }
  }

  return {
    steps: bundle.steps.map((step) => ({
      key: step.key,
      id: step.id,
      version: step.version,
      activated: step.status === "draft",
    })),
    pipeline:
      bundle.pipeline && handle
        ? {
            id: handle.id,
            key: handle.key,
            versionId: bundle.pipeline.id,
            version: bundle.pipeline.version,
            activated: pipelineDraft !== null,
          }
        : null,
    automation:
      bundle.automation && locked
        ? {
            id: locked.id,
            key: locked.key,
            versionId: bundle.automation.id,
            version: bundle.automation.version,
            activated: automationDraft !== null,
            enabled,
          }
        : null,
    createdPipelineId,
  };
};
