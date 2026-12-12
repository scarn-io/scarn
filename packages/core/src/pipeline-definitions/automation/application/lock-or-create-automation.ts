import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { PersistenceError } from "@scarn/core/lib/errors";
import type { AutomationDocument } from "@scarn/sdk/contracts/automation-document";
import { AutomationEntity } from "../domain/automation-entity";
import type { AutomationRepo } from "./automation-repo";

/** The automation with this key, created (disabled, with no versions) when the project has none. */
export const lockOrCreateAutomation = async (
  projectId: UuidV7,
  document: AutomationDocument,
  deps: { automationRepo: AutomationRepo },
  tx: DbExecutor,
): Promise<AutomationEntity> => {
  const existing = await deps.automationRepo.lockByKey(
    projectId,
    document.key,
    tx,
  );
  if (existing) {
    return existing;
  }
  await deps.automationRepo.insert(
    AutomationEntity.create({
      projectId,
      key: document.key,
      title: document.title ?? null,
      scope: document.scope,
    }),
    tx,
  );
  const locked = await deps.automationRepo.lockByKey(
    projectId,
    document.key,
    tx,
  );
  if (!locked) {
    throw new PersistenceError(`Automation '${document.key}' was not created`);
  }
  return locked;
};
