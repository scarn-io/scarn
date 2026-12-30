import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { type MyMachineContract } from "../contracts/machine-read-contracts";
import { machineToContract } from "./machine-contract-mapper";
import type { MachineRepo } from "./machine-repo";

/** The caller's machines, oldest first. Presence is per project, so it isn't included. */
export const listMyMachines = async (deps: {
  userAuthz: Pick<UserAuthorizationService, "actorId">;
  machineRepo: Pick<MachineRepo, "listByUser">;
  dbExecutor?: DbExecutor | undefined;
}): Promise<MyMachineContract[]> => {
  const machines = await deps.machineRepo.listByUser(
    deps.userAuthz.actorId,
    deps.dbExecutor,
  );
  return machines.map(machineToContract);
};
