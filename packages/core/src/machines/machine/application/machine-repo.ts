import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type {
  Machine,
  MachineOverrideCounts,
  MachineReport,
  ProjectMachine,
} from "../domain/machine";

export interface MachineRepo {
  /**
   * Creates or updates the machine from a worker's report and links it to
   * `projectId`. Fields the report leaves null keep their stored values.
   * `inserted` is true only when this report created the machine.
   */
  recordReport(
    report: MachineReport,
    projectId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<{ inserted: boolean }>;
  /**
   * Sets the pair's `last_polled_at` to `now` unless it was set less than
   * `MACHINE_POLL_RECORD_INTERVAL_MS` ago. Links the pair if needed. Does
   * nothing for a machine with no `machines` row (a worker that never asked
   * for a token). Returns whether it wrote.
   */
  recordProjectPoll(
    poll: { userId: UuidV7; machineId: string; projectId: UuidV7; now: Date },
    dbExecutor?: DbExecutor,
  ): Promise<boolean>;
  /**
   * The CLI version last reported by the machine holding the task run's
   * claim, or null when the claim names no machine or the machine never
   * reported a version.
   */
  findClaimingCliVersion(
    taskRunId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<string | null>;
  /** The user's machines, oldest first. */
  listByUser(userId: UuidV7, dbExecutor?: DbExecutor): Promise<Machine[]>;
  /** Every member's machines linked to the project, oldest first. */
  listByProject(
    projectId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<ProjectMachine[]>;
  /**
   * How many of the project's machines last reported a machine override for
   * each connector (ADR 0035 decision 11). Unreadable rows are logged and
   * skipped.
   */
  countOverridesByProject(
    projectId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<MachineOverrideCounts>;
  /** Deletes the machine and its project links. Returns whether it existed. */
  remove(
    userId: UuidV7,
    machineId: string,
    dbExecutor?: DbExecutor,
  ): Promise<boolean>;
}
