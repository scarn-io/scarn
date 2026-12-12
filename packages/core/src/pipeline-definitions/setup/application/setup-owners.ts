import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { SetupOwnerContract } from "../contracts/setup-contracts";
import type { SetupEntity } from "../domain/setup-entity";
import { setupUpgradeAvailable } from "./setup-contract-mapper";
import type { LibraryPackageInfo } from "./library-package-info";
import type { SetupRepo } from "./setup-repo";

export type SetupOwnerDeps = {
  setupRepo: SetupRepo;
  libraryPackageInfo: LibraryPackageInfo;
  dbExecutor?: DbExecutor | undefined;
};

const setupToOwner = (
  setup: SetupEntity,
  serverVersion: string,
): NonNullable<SetupOwnerContract> => ({
  id: setup.id,
  key: setup.key,
  kind: setup.kind,
  state: setup.state,
  upgradeAvailable: setupUpgradeAvailable(setup, serverVersion),
});

/**
 * Loads, in one query, the setups that own listed definitions (decision 29)
 * and returns a lookup from a definition's `setupId` to its owner; a null
 * `setupId` (in git) or an unreadable setup maps to null.
 */
export const loadSetupOwners = async (
  projectId: UuidV7,
  setupIds: readonly (UuidV7 | null)[],
  { setupRepo, libraryPackageInfo, dbExecutor }: SetupOwnerDeps,
): Promise<(setupId: UuidV7 | null) => SetupOwnerContract> => {
  const ids = [
    ...new Set(setupIds.filter((id): id is UuidV7 => id !== null)),
  ];
  const owners = new Map(
    (await setupRepo.listByIds(projectId, ids, dbExecutor)).map((setup) => [
      setup.id,
      setupToOwner(setup, libraryPackageInfo.version),
    ]),
  );
  return (setupId) => (setupId === null ? null : (owners.get(setupId) ?? null));
};
