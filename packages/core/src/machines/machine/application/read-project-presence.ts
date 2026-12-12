import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { UsageMeterRepo } from "@scarn/core/billing/usage-meter/application/usage-meter-repo";
import { currentBillingPeriod } from "@scarn/core/billing/usage-meter/domain/billing-period";
import type {
  WorkSignalConnectionConfig,
  WorkSignalPresence,
} from "@scarn/core/tasks/task-run/application/work-signal";
import { deriveProjectPresence, type ProjectPresence } from "../domain/presence";
import type { MachineRepo } from "./machine-repo";

export type ReadProjectPresenceDeps = {
  machineRepo: Pick<MachineRepo, "listByProject">;
  usageMeterRepo: Pick<UsageMeterRepo, "loadForPeriod">;
  workSignalPresence: WorkSignalPresence;
  workSignalConnection: WorkSignalConnectionConfig | null;
  timeProvider: TimeProvider;
  dbExecutor?: DbExecutor | undefined;
};

/**
 * Reads a project's presence (ADR 0028): its members' machines from the
 * database, which of them hold a push socket from the work-signal DO (cached
 * per project by `workSignalPresence`), and whether push can be trusted at
 * all: configured, and the org under its push meter. Read only; it adds no
 * usage. The caller has already checked the actor may see the project.
 *
 * The DO is still asked when the org is over its meter, since sockets opened
 * before the cap stay connected and still prove a machine online.
 */
export const readProjectPresence = async (
  project: { id: UuidV7; orgId: UuidV7 },
  deps: ReadProjectPresenceDeps,
): Promise<ProjectPresence> => {
  const now = deps.timeProvider.now();
  const pushConfigured = deps.workSignalConnection !== null;
  const [machines, meter, connected] = await Promise.all([
    deps.machineRepo.listByProject(project.id, deps.dbExecutor),
    deps.usageMeterRepo.loadForPeriod(
      project.orgId,
      currentBillingPeriod(now),
    ),
    pushConfigured
      ? deps.workSignalPresence.readConnectedMachines(project.id)
      : Promise.resolve({ status: "unavailable" as const }),
  ]);
  return deriveProjectPresence({
    machines,
    connectedMachineIds:
      connected.status === "ok" ? connected.machineIds : null,
    pushConfigured,
    pushMeterExceeded: meter !== null && !meter.canRecordSignalToken(),
    now,
  });
};
