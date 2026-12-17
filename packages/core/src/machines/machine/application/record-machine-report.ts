import type { Logger } from "@scarn/observability/logging";
import { AnalyticsEvents } from "@scarn/observability/analytics/events";
import type { AnalyticsPort } from "@scarn/core/lib/analytics/analytics-port";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { MachineReportInput } from "../contracts/machine-contracts";
import type { MachineRepo } from "./machine-repo";

/**
 * Records what a worker reported about its machine and links the machine to
 * the project. The caller has already checked the user may work on the
 * project. Returns the machine id, or null when the report has none (an
 * older CLI), in which case nothing is written. The first report of a
 * machine sends `machine_first_seen`.
 */
export const recordMachineReport = async (
  userId: UuidV7,
  projectId: UuidV7,
  input: MachineReportInput,
  deps: {
    machineRepo: Pick<MachineRepo, "recordReport">;
    analytics: AnalyticsPort;
  },
  dbExecutor?: DbExecutor,
): Promise<string | null> => {
  if (input.machineId === undefined) {
    return null;
  }
  const { inserted } = await deps.machineRepo.recordReport(
    {
      userId,
      machineId: input.machineId,
      name: input.machineName ?? null,
      cliVersion: input.cliVersion ?? null,
      providers: input.providers ?? null,
      connectorOverrides: input.connectorOverrides ?? null,
    },
    projectId,
    dbExecutor,
  );
  if (inserted) {
    deps.analytics.capture(userId, AnalyticsEvents.MachineFirstSeen, {
      project_id: projectId,
      cli_version: input.cliVersion ?? null,
      providers: input.providers?.ids ?? [],
    });
  }
  return input.machineId;
};

/**
 * Records that a machine polled the project's claim route, at most once a
 * minute per (machine, project). Never fails the poll: a write error is
 * logged and swallowed.
 */
export const recordMachinePoll = async (
  poll: {
    userId: UuidV7;
    machineId: string | undefined;
    projectId: UuidV7;
    now: Date;
  },
  deps: {
    machineRepo: Pick<MachineRepo, "recordProjectPoll">;
    logger?: Logger | undefined;
  },
  dbExecutor?: DbExecutor,
): Promise<void> => {
  const { machineId } = poll;
  if (machineId === undefined) {
    return;
  }
  try {
    await deps.machineRepo.recordProjectPoll(
      { ...poll, machineId },
      dbExecutor,
    );
  } catch (error) {
    deps.logger?.warn(
      { projectId: poll.projectId, error },
      "Could not record the machine's claim poll",
    );
  }
};
