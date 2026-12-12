import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { ResourceNotFoundError } from "@scarn/core/lib/errors";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import type { SetupContract } from "../contracts/setup-contracts";
import { setupToContract } from "./setup-contract-mapper";
import type { LibraryPackageInfo } from "./library-package-info";
import type { SetupRepo } from "./setup-repo";

/**
 * `GET /projects/:projectId/setups/:setupId`: a setup, archived or not, with
 * its state, every key it owns or owned (a graduated setup's history), and
 * whether the server's SDK is newer than the one it was built with.
 */
export const getSetup = async (
  input: { projectId: UuidV7; setupId: UuidV7 },
  {
    userAuthz,
    setupRepo,
    libraryPackageInfo,
    dbExecutor,
  }: {
    userAuthz: UserAuthorizationService;
    setupRepo: SetupRepo;
    libraryPackageInfo: LibraryPackageInfo;
    dbExecutor?: DbExecutor | undefined;
  },
): Promise<SetupContract> => {
  await userAuthz.requireProjectPermission({
    projectId: input.projectId,
    permission: "executions:read",
    dbExecutor,
  });
  const setup = await setupRepo.findById(
    input.projectId,
    input.setupId,
    dbExecutor,
  );
  if (!setup) {
    throw new ResourceNotFoundError("Setup", input.setupId);
  }
  const keys = await setupRepo.listKeys(setup.id, dbExecutor);
  return setupToContract(setup, keys, libraryPackageInfo.version);
};

/**
 * `GET /projects/:projectId/setups/by-key/:key`: the live (not uninstalled)
 * setup with base key `key`, shaped as {@link getSetup}.
 */
export const getSetupByKey = async (
  input: { projectId: UuidV7; key: string },
  {
    userAuthz,
    setupRepo,
    libraryPackageInfo,
    dbExecutor,
  }: {
    userAuthz: UserAuthorizationService;
    setupRepo: SetupRepo;
    libraryPackageInfo: LibraryPackageInfo;
    dbExecutor?: DbExecutor | undefined;
  },
): Promise<SetupContract> => {
  await userAuthz.requireProjectPermission({
    projectId: input.projectId,
    permission: "executions:read",
    dbExecutor,
  });
  const setup = await setupRepo.findLiveByKey(
    input.projectId,
    input.key,
    dbExecutor,
  );
  if (!setup) {
    throw new ResourceNotFoundError("Setup", input.key);
  }
  const keys = await setupRepo.listKeys(setup.id, dbExecutor);
  return setupToContract(setup, keys, libraryPackageInfo.version);
};
