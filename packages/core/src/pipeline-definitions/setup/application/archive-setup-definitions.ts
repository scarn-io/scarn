import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { StepDefinitionRepo } from "@scarn/core/pipeline-definitions/step-definition/application/step-definition-repo";
import type { ConcurrencyGroupRepo } from "@scarn/core/pipeline-definitions/concurrency-group/application/concurrency-group-repo";
import { syncStepConcurrencyGroup } from "@scarn/core/pipeline-definitions/concurrency-group/application/sync-declared-concurrency-groups";
import type { PipelineGraphRepo } from "@scarn/core/pipeline-definitions/pipeline-graph/application/pipeline-graph-repo";
import type { AutomationRepo } from "@scarn/core/pipeline-definitions/automation/application/automation-repo";
import type { SetupKeyRef } from "./setup-repo";

export type ArchiveSetupDefinitionsDeps = {
  stepDefinitionRepo: StepDefinitionRepo;
  concurrencyGroupRepo: ConcurrencyGroupRepo;
  pipelineGraphRepo: PipelineGraphRepo;
  automationRepo: AutomationRepo;
};

/**
 * Archives the definitions behind `keys`, which setup `setupId` owns, as
 * its own action (so the direct-edit guard doesn't apply): every active
 * version of a step, the pipeline, and the automation, which has no
 * archive and is disabled instead so it stops running. A key whose
 * definition is already gone, or no longer the setup's, is left alone.
 */
export const archiveSetupDefinitions = async (
  projectId: UuidV7,
  setupId: UuidV7,
  keys: readonly SetupKeyRef[],
  now: Date,
  deps: ArchiveSetupDefinitionsDeps,
  tx: DbExecutor,
): Promise<void> => {
  for (const ref of keys) {
    switch (ref.definitionKind) {
      case "step": {
        const versions = await deps.stepDefinitionRepo.listByKey(
          projectId,
          ref.key,
          tx,
        );
        let last = null;
        for (const version of versions) {
          if (version.status !== "active" || version.setupId !== setupId) {
            continue;
          }
          last = await deps.stepDefinitionRepo.save(version.archive(now), tx);
        }
        if (last) {
          await syncStepConcurrencyGroup(last, now, deps, tx);
        }
        break;
      }
      case "pipeline": {
        const found = await deps.pipelineGraphRepo.findHandleByKey(
          projectId,
          ref.key,
          tx,
        );
        if (!found || found.isArchived || found.setupId !== setupId) break;
        const locked = await deps.pipelineGraphRepo.lockHandle(found.id, tx);
        if (locked && !locked.isArchived) {
          await deps.pipelineGraphRepo.updateHandle(locked.archive(now), tx);
        }
        break;
      }
      case "automation": {
        const automation = await deps.automationRepo.lockByKey(
          projectId,
          ref.key,
          tx,
        );
        if (
          automation &&
          automation.setupId === setupId &&
          automation.scope === "project" &&
          automation.enabled
        ) {
          await deps.automationRepo.update(automation.disable(now), tx);
        }
        break;
      }
    }
  }
};
