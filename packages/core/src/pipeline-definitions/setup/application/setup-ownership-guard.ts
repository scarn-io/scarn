import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { DefinitionOwnedBySetupError } from "../domain/setup-ownership-errors";
import type { SetupKeyRef, SetupRepo } from "./setup-repo";

/**
 * Throws {@link DefinitionOwnedBySetupError} when a live setup other than
 * `allowSetupId` owns any of `keys` (setups-and-library decision 19). The
 * setup's own writes pass its id; every other direct write passes none.
 */
export const assertKeysNotOwnedBySetup = async (
  projectId: UuidV7,
  keys: readonly SetupKeyRef[],
  deps: { setupRepo: Pick<SetupRepo, "findLiveOwnersOfKeys"> },
  dbExecutor: DbExecutor | undefined,
  { allowSetupId = null }: { allowSetupId?: UuidV7 | null } = {},
): Promise<void> => {
  const owners = await deps.setupRepo.findLiveOwnersOfKeys(
    projectId,
    keys,
    dbExecutor,
  );
  const owner = owners.find((each) => each.setup.id !== allowSetupId);
  if (owner) {
    throw new DefinitionOwnedBySetupError(
      owner.definitionKind,
      owner.key,
      owner.setup,
    );
  }
};
