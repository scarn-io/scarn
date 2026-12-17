import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { MachineOverrideCounts } from "../domain/machine";
import type { MachineRepo } from "./machine-repo";

/**
 * How many of a project's machines use their own key for each connector (a
 * machine override, ADR 0035 decisions 9 and 11), by connector id, for "N
 * machines use their own key". Counts every member's machine linked to the
 * project as its worker last reported, online or not; names are never read
 * back. The caller has already checked the actor may see the project.
 */
export const countProjectMachineOverrides = async (
  projectId: UuidV7,
  deps: {
    machineRepo: Pick<MachineRepo, "countOverridesByProject">;
    dbExecutor?: DbExecutor | undefined;
  },
): Promise<MachineOverrideCounts> =>
  await deps.machineRepo.countOverridesByProject(projectId, deps.dbExecutor);
