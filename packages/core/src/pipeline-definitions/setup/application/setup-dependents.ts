import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { PipelineGraphRepo } from "@scarn/core/pipeline-definitions/pipeline-graph/application/pipeline-graph-repo";
import type { AutomationRepo } from "@scarn/core/pipeline-definitions/automation/application/automation-repo";
import type { AutomationDocument } from "@scarn/sdk/contracts/automation-document";
import type { SetupDependent } from "../domain/setup-rebuild-errors";
import type { SetupKeyRef, SetupRepo } from "./setup-repo";

export type SetupDependentsDeps = {
  setupRepo: Pick<SetupRepo, "findLiveOwnersOfKeys">;
  pipelineGraphRepo: Pick<PipelineGraphRepo, "listByProjectId">;
  automationRepo: Pick<AutomationRepo, "listByProjectId">;
};

/** Every key an automation document's routes start or attach, by kind. */
const automationTargets = (document: AutomationDocument): SetupKeyRef[] =>
  document.rules.flatMap((rule) =>
    [
      ...rule.next.routes,
      ...(rule.next.otherwise === undefined ? [] : [rule.next.otherwise]),
    ].flatMap((target): SetupKeyRef[] => {
      switch (target.kind) {
        case "step":
          return [{ definitionKind: "step", key: target.to }];
        case "pipeline":
          return [{ definitionKind: "pipeline", key: target.to }];
        case "attach":
          return [{ definitionKind: "automation", key: target.automation }];
        case "skip":
          return [];
      }
    }),
  );

const refId = (ref: SetupKeyRef) => `${ref.definitionKind}:${ref.key}`;

/**
 * The definitions outside setup `setupId` that use one of `keys` (the keys
 * it owns), shared by Reconfigure, Upgrade, a builder Save and Uninstall
 * (setups-and-library decisions 20–23): an unarchived pipeline whose
 * current version pins one of its steps, and a live automation whose
 * latest active version routes to one of its steps or its pipeline, or
 * attaches its automation. Each names its owner: another live setup, or
 * git. One entry per dependent and key it uses, in kind and key order.
 */
export const findSetupDependents = async (
  projectId: UuidV7,
  setupId: UuidV7,
  keys: readonly SetupKeyRef[],
  deps: SetupDependentsDeps,
  tx: DbExecutor,
): Promise<SetupDependent[]> => {
  if (keys.length === 0) return [];
  const owned = new Set(keys.map(refId));
  const found: Omit<SetupDependent, "owner">[] = [];

  const pipelines = await deps.pipelineGraphRepo.listByProjectId(
    projectId,
    {},
    tx,
  );
  for (const { handle, currentVersion } of pipelines) {
    if (handle.isArchived || handle.setupId === setupId || !currentVersion) {
      continue;
    }
    for (const step of currentVersion.steps) {
      const uses: SetupKeyRef = { definitionKind: "step", key: step.stepKey };
      if (owned.has(refId(uses))) {
        found.push({ definitionKind: "pipeline", key: handle.key, uses });
      }
    }
  }

  const automations = await deps.automationRepo.listByProjectId(projectId, tx);
  for (const { automation, latestVersion } of automations) {
    if (automation.setupId === setupId || !latestVersion) continue;
    const seen = new Set<string>();
    for (const uses of automationTargets(latestVersion.document)) {
      const id = refId(uses);
      if (owned.has(id) && !seen.has(id)) {
        seen.add(id);
        found.push({ definitionKind: "automation", key: automation.key, uses });
      }
    }
  }

  const owners = await deps.setupRepo.findLiveOwnersOfKeys(
    projectId,
    found.map(({ definitionKind, key }) => ({ definitionKind, key })),
    tx,
  );
  return found
    .map((dependent): SetupDependent => {
      const owner = owners.find(
        (each) =>
          each.definitionKind === dependent.definitionKind &&
          each.key === dependent.key,
      );
      return {
        ...dependent,
        owner: owner ? { kind: "setup", key: owner.setup.key } : { kind: "git" },
      };
    })
    .sort(
      (left, right) =>
        left.definitionKind.localeCompare(right.definitionKind) ||
        left.key.localeCompare(right.key) ||
        refId(left.uses).localeCompare(refId(right.uses)),
    );
};
