import { and, asc, eq, isNotNull, sql } from "drizzle-orm";
import type { Logger } from "@scarn/observability/logging";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  machineProjects,
  machines,
  taskRuns,
} from "@scarn/core/lib/db/schema";
import {
  readRowsSkippingUnreadable,
  type StoredReadResult,
} from "@scarn/core/lib/db/stored-json";
import type { MachineRepo } from "../application/machine-repo";
import {
  CURRENT_MACHINE_SCHEMA_VERSION,
  readStoredMachineProviders,
} from "../contracts/machine-providers-stored";
import { readStoredMachineConnectorOverrides } from "../contracts/machine-connector-overrides-stored";
import {
  countMachineOverrides,
  MACHINE_POLL_RECORD_INTERVAL_MS,
  NO_MACHINE_PROVIDERS,
  type Machine,
  type MachineConnectorOverride,
  type MachineOverrideCounts,
  type MachineReport,
  type ProjectMachine,
} from "../domain/machine";

type MachineRow = typeof machines.$inferSelect;

/** Reads a `machines` row through `readStoredMachineProviders`. */
export const readMachineRow = (row: MachineRow): StoredReadResult<Machine> => {
  const read = readStoredMachineProviders(row.schemaVersion, row);
  if (!read.success) {
    return read;
  }
  return {
    success: true,
    value: {
      userId: parseUuidV7(row.userId),
      machineId: row.machineId,
      name: row.name,
      cliVersion: row.cliVersion,
      providers: read.value,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    },
  };
};

const describeRow = (row: { machine: MachineRow }) => ({
  table: "machines",
  userId: row.machine.userId,
  machineId: row.machine.machineId,
});

export class DrizzleMachineRepo implements MachineRepo {
  constructor(private readonly logger: Logger) {}

  async recordReport(
    report: MachineReport,
    projectId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<{ inserted: boolean }> {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .insert(machines)
      .values({
        userId: report.userId,
        machineId: report.machineId,
        name: report.name ?? report.machineId,
        cliVersion: report.cliVersion,
        providersJson: report.providers ?? NO_MACHINE_PROVIDERS,
        schemaVersion: CURRENT_MACHINE_SCHEMA_VERSION,
      })
      .onConflictDoUpdate({
        target: [machines.userId, machines.machineId],
        set: {
          ...(report.name === null ? {} : { name: report.name }),
          ...(report.cliVersion === null
            ? {}
            : { cliVersion: report.cliVersion }),
          ...(report.providers === null
            ? {}
            : {
                providersJson: report.providers,
                schemaVersion: CURRENT_MACHINE_SCHEMA_VERSION,
              }),
          updatedAt: sql`now()`,
        },
      })
      .returning({ inserted: sql<boolean>`(xmax = 0)` });
    const overrides = report.connectorOverrides ?? null;
    const link = db.insert(machineProjects).values({
      userId: report.userId,
      machineId: report.machineId,
      projectId,
      ...(overrides === null ? {} : { connectorOverridesJson: overrides }),
    });
    await (overrides === null
      ? link.onConflictDoNothing()
      : link.onConflictDoUpdate({
          target: [
            machineProjects.userId,
            machineProjects.machineId,
            machineProjects.projectId,
          ],
          set: { connectorOverridesJson: overrides },
        }));
    return { inserted: row?.inserted === true };
  }

  async recordProjectPoll(
    poll: { userId: UuidV7; machineId: string; projectId: UuidV7; now: Date },
    dbExecutor?: DbExecutor,
  ): Promise<boolean> {
    const db = dbExecutor ?? getDb();
    const throttledBefore = new Date(
      poll.now.getTime() - MACHINE_POLL_RECORD_INTERVAL_MS,
    );
    const written = await db
      .insert(machineProjects)
      .select(
        db
          .select({
            userId: machines.userId,
            machineId: machines.machineId,
            projectId: sql<string>`${poll.projectId}::uuid`.as("project_id"),
            lastPolledAt: sql<Date>`${poll.now.toISOString()}::timestamptz`.as(
              "last_polled_at",
            ),
            createdAt: sql<Date>`now()`.as("created_at"),
          })
          .from(machines)
          .where(
            and(
              eq(machines.userId, poll.userId),
              eq(machines.machineId, poll.machineId),
            ),
          ),
      )
      .onConflictDoUpdate({
        target: [
          machineProjects.userId,
          machineProjects.machineId,
          machineProjects.projectId,
        ],
        set: { lastPolledAt: poll.now },
        setWhere: sql`${machineProjects.lastPolledAt} IS NULL OR ${machineProjects.lastPolledAt} <= ${throttledBefore.toISOString()}::timestamptz`,
      })
      .returning({ machineId: machineProjects.machineId });
    return written.length > 0;
  }

  async findClaimingCliVersion(taskRunId: UuidV7, dbExecutor?: DbExecutor) {
    const [row] = await (dbExecutor ?? getDb())
      .select({ cliVersion: machines.cliVersion })
      .from(taskRuns)
      .innerJoin(
        machines,
        and(
          eq(machines.userId, taskRuns.claimedByUserId),
          eq(machines.machineId, taskRuns.claimedByMachineId),
        ),
      )
      .where(eq(taskRuns.id, taskRunId))
      .limit(1);
    return row?.cliVersion ?? null;
  }

  async listByUser(userId: UuidV7, dbExecutor?: DbExecutor) {
    const db = dbExecutor ?? getDb();
    const rows = await db
      .select()
      .from(machines)
      .where(eq(machines.userId, userId))
      .orderBy(asc(machines.createdAt), asc(machines.machineId));
    return readRowsSkippingUnreadable(
      rows.map((machine) => ({ machine })),
      ({ machine }) => readMachineRow(machine),
      this.logger,
      describeRow,
    );
  }

  async listByProject(
    projectId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<ProjectMachine[]> {
    const db = dbExecutor ?? getDb();
    const rows = await db
      .select({
        machine: machines,
        projectId: machineProjects.projectId,
        lastPolledAt: machineProjects.lastPolledAt,
      })
      .from(machineProjects)
      .innerJoin(
        machines,
        and(
          eq(machines.userId, machineProjects.userId),
          eq(machines.machineId, machineProjects.machineId),
        ),
      )
      .where(eq(machineProjects.projectId, projectId))
      .orderBy(asc(machines.createdAt), asc(machines.machineId));
    return readRowsSkippingUnreadable(
      rows,
      (row): StoredReadResult<ProjectMachine> => {
        const read = readMachineRow(row.machine);
        return read.success
          ? {
              success: true,
              value: {
                ...read.value,
                projectId: parseUuidV7(row.projectId),
                lastPolledAt: row.lastPolledAt,
              },
            }
          : read;
      },
      this.logger,
      describeRow,
    );
  }

  async countOverridesByProject(
    projectId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<MachineOverrideCounts> {
    const db = dbExecutor ?? getDb();
    const rows = await db
      .select({
        userId: machineProjects.userId,
        machineId: machineProjects.machineId,
        connectorOverridesJson: machineProjects.connectorOverridesJson,
      })
      .from(machineProjects)
      .where(
        and(
          eq(machineProjects.projectId, projectId),
          isNotNull(machineProjects.connectorOverridesJson),
        ),
      );
    return countMachineOverrides(
      readRowsSkippingUnreadable(
        rows,
        (row): StoredReadResult<{
          connectorOverrides: MachineConnectorOverride[];
        }> => {
          const read = readStoredMachineConnectorOverrides(
            row.connectorOverridesJson,
          );
          return read.success
            ? { success: true, value: { connectorOverrides: read.value } }
            : read;
        },
        this.logger,
        (row) => ({
          table: "machine_projects",
          userId: row.userId,
          machineId: row.machineId,
          projectId,
        }),
      ),
    );
  }

  async remove(
    userId: UuidV7,
    machineId: string,
    dbExecutor?: DbExecutor,
  ): Promise<boolean> {
    const db = dbExecutor ?? getDb();
    const deleted = await db
      .delete(machines)
      .where(
        and(eq(machines.userId, userId), eq(machines.machineId, machineId)),
      )
      .returning({ machineId: machines.machineId });
    return deleted.length > 0;
  }
}
