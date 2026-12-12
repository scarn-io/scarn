import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { TakenOverFromContract } from "@scarn/core/pipeline-definitions/setup/contracts/setup-contracts";
import {
  takeOverSetupKey,
  type TakeOverSetupKeyDeps,
} from "@scarn/core/pipeline-definitions/setup/application/take-over-setup-key";
import type { AutomationRepo } from "./automation-repo";

/**
 * A push of automation `key` takes it over from the setup that owns it, if
 * any (setups-and-library decision 17), and hands it back to git by
 * clearing its `setup_id`. Returns the setup it was taken from.
 */
export const takeOverAutomation = async (
  projectId: UuidV7,
  key: string,
  deps: TakeOverSetupKeyDeps & { automationRepo: AutomationRepo },
  tx: DbExecutor,
): Promise<TakenOverFromContract | null> => {
  const takenOverFrom = await takeOverSetupKey(
    projectId,
    { definitionKind: "automation", key },
    deps,
    tx,
  );
  const locked = await deps.automationRepo.lockByKey(projectId, key, tx);
  if (locked && locked.setupId !== null) {
    await deps.automationRepo.update(
      locked.withSetupId(null, deps.timeProvider.now()),
      tx,
    );
  }
  return takenOverFrom;
};
