import { inArray, sql } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { taskRuns } from "@scarn/core/lib/db/schema";
import { readRowsSkippingUnreadable } from "@scarn/core/lib/db/stored-json";
import {
  systemTimeProvider,
  type TimeProvider,
} from "@scarn/core/lib/time-provider";
import { noopLogger, type Logger } from "@scarn/observability/logging";
import type {
  TaskRunOutcome,
  TaskRunSnapshot,
  TaskRunSnapshotReader,
} from "../application/task-run-snapshot-reader";
import { readStoredTaskRun } from "../contracts/task-run-stored";
import { effectiveTaskRunStatus } from "../domain/task-run-entity";

/**
 * One query over `task_runs` alone per read. Snapshots take the scalar
 * columns of every run and `result_json` only for the runs in
 * `resultTaskRunIds`; outcomes take both JSON columns. The JSON is read
 * through `readStoredTaskRun`; `status` gets the liveness overlay against the
 * reader's clock, as `DrizzleTaskRunRepo` rehydration does.
 */
export class DrizzleTaskRunSnapshotReader implements TaskRunSnapshotReader {
  private readonly timeProvider: TimeProvider;

  private readonly logger: Logger;

  constructor(
    timeProvider: TimeProvider = systemTimeProvider,
    logger: Logger = noopLogger,
  ) {
    this.timeProvider = timeProvider;
    this.logger = logger;
  }

  async loadMany(
    taskRunIds: readonly UuidV7[],
    resultTaskRunIds: readonly UuidV7[],
    dbExecutor?: DbExecutor,
  ): Promise<TaskRunSnapshot[]> {
    const ids = [...new Set(taskRunIds)];
    if (ids.length === 0) {
      return [];
    }
    const resultIds = [...new Set(resultTaskRunIds)];
    const db = dbExecutor ?? getDb();
    const rows = await db
      .select({
        id: taskRuns.id,
        status: taskRuns.status,
        leaseExpiresAt: taskRuns.leaseExpiresAt,
        executionDeadlineAt: taskRuns.executionDeadlineAt,
        startedAt: taskRuns.startedAt,
        completedAt: taskRuns.completedAt,
        workBranch: taskRuns.workBranch,
        sessionRestored: taskRuns.sessionRestored,
        resultJson:
          resultIds.length === 0
            ? sql<unknown>`null`
            : sql<unknown>`case when ${inArray(taskRuns.id, resultIds)} then ${taskRuns.resultJson} end`.mapWith(
                taskRuns.resultJson,
              ),
      })
      .from(taskRuns)
      .where(inArray(taskRuns.id, ids));

    const evaluatedAt = this.timeProvider.now();
    return readRowsSkippingUnreadable(
      rows,
      (row) => {
        const stored = readStoredTaskRun({
          resultJson: row.resultJson,
          errorJson: null,
        });
        return stored.success
          ? {
              success: true,
              value: {
                id: parseUuidV7(row.id),
                status: effectiveTaskRunStatus(row, evaluatedAt),
                startedAt: row.startedAt,
                completedAt: row.completedAt,
                workBranch: row.workBranch,
                sessionRestored: row.sessionRestored,
                resultJson: stored.value.resultJson,
              },
            }
          : stored;
      },
      this.logger,
      (row) => ({ table: "task_runs", taskRunId: row.id }),
    );
  }

  async loadOutcomes(
    taskRunIds: readonly UuidV7[],
    dbExecutor?: DbExecutor,
  ): Promise<TaskRunOutcome[]> {
    const ids = [...new Set(taskRunIds)];
    if (ids.length === 0) {
      return [];
    }
    const db = dbExecutor ?? getDb();
    const rows = await db
      .select({
        id: taskRuns.id,
        status: taskRuns.status,
        leaseExpiresAt: taskRuns.leaseExpiresAt,
        executionDeadlineAt: taskRuns.executionDeadlineAt,
        workBranch: taskRuns.workBranch,
        resultJson: taskRuns.resultJson,
        errorJson: taskRuns.errorJson,
      })
      .from(taskRuns)
      .where(inArray(taskRuns.id, ids));

    const evaluatedAt = this.timeProvider.now();
    return readRowsSkippingUnreadable(
      rows,
      (row) => {
        const stored = readStoredTaskRun(row);
        return stored.success
          ? {
              success: true,
              value: {
                id: parseUuidV7(row.id),
                status: effectiveTaskRunStatus(row, evaluatedAt),
                resultJson: stored.value.resultJson,
                errorJson: stored.value.errorJson,
                workBranch: row.workBranch,
              },
            }
          : stored;
      },
      this.logger,
      (row) => ({ table: "task_runs", taskRunId: row.id }),
    );
  }
}
