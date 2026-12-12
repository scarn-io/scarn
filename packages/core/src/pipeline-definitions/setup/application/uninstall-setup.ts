import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import {
  setupActionInputSchema,
  type SetupActionInput,
  type UninstallSetupResult,
} from "../contracts/setup-action-contracts";
import {
  SetupHasDependentsError,
  SetupNotActiveError,
} from "../domain/setup-rebuild-errors";
import {
  archiveSetupDefinitions,
  type ArchiveSetupDefinitionsDeps,
} from "./archive-setup-definitions";
import type { LibraryPackageInfo } from "./library-package-info";
import { loadSetupForAction } from "./rebuild-library-setup";
import { setupToContract } from "./setup-contract-mapper";
import { findSetupDependents } from "./setup-dependents";
import type { SetupRepo } from "./setup-repo";

export type UninstallSetupDeps = ArchiveSetupDefinitionsDeps & {
  setupRepo: SetupRepo;
  libraryPackageInfo: LibraryPackageInfo;
  timeProvider: TimeProvider;
};

/**
 * `DELETE /projects/:projectId/setups/:setupId` (setups-and-library
 * decisions 18 and 23): in one transaction, archives every definition whose
 * key the setup still owns (its steps' active versions and its pipeline;
 * its automation, which has no archive, is disabled), then archives the
 * setup. The keys stay listed, so its history survives, and keys a push
 * took over are left alone. Works in any state; an uninstalled setup is
 * 409 `SETUP_NOT_ACTIVE`. Fails, writing nothing, with 409
 * `SETUP_HAS_DEPENDENTS` naming each definition outside the setup that
 * uses one of its keys. Needs `pipelines:write`.
 */
export const uninstallSetup = async (
  input: SetupActionInput,
  {
    userAuthz,
    dbExecutor,
    ...deps
  }: UninstallSetupDeps & {
    userAuthz: UserAuthorizationService;
    dbExecutor?: DbExecutor | undefined;
  },
): Promise<UninstallSetupResult> => {
  const { projectId, setupId } = setupActionInputSchema.parse(input);
  await userAuthz.requireProjectPermission({
    projectId,
    permission: "pipelines:write",
    dbExecutor,
  });
  const run = async (tx: DbExecutor): Promise<UninstallSetupResult> => {
    const setup = await loadSetupForAction(projectId, setupId, deps, tx);
    if (!setup.isLive) throw new SetupNotActiveError(setup, "uninstall");
    const owned = (await deps.setupRepo.listKeys(setup.id, tx))
      .filter((each) => each.ownedUntil === null)
      .map(({ definitionKind, key }) => ({ definitionKind, key }));
    const dependents = await findSetupDependents(
      projectId,
      setup.id,
      owned,
      deps,
      tx,
    );
    if (dependents.length > 0) {
      throw new SetupHasDependentsError(setup, dependents);
    }
    const now = deps.timeProvider.now();
    await archiveSetupDefinitions(projectId, setup.id, owned, now, deps, tx);
    const archived = await deps.setupRepo.update(setup.archive(now), tx);
    const keys = await deps.setupRepo.listKeys(setup.id, tx);
    return {
      setup: setupToContract(archived, keys, deps.libraryPackageInfo.version),
      archived: owned,
    };
  };
  return dbExecutor
    ? await dbExecutor.transaction(run)
    : await getDb().transaction(run);
};
