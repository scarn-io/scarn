import { and, desc, eq, inArray, isNotNull, type SQL } from "drizzle-orm";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  laneGroups,
  lanes,
  nodeVisits,
  pipelineRuns,
  taskRuns,
  tasks,
} from "@scarn/core/lib/db/schema";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { PersistenceError } from "@scarn/core/lib/errors";
import { readRowsSkippingUnreadable } from "@scarn/core/lib/db/stored-json";
import { noopLogger, type Logger } from "@scarn/observability/logging";
import type { WorkItemId } from "@scarn/core/work-items/work-item/domain/work-item-id";
import type {
  Lane,
  LaneGroup,
  LaneGroupPatch,
  LanePatch,
} from "../domain/engine/types";
import type {
  PipelineRunHistory,
  PipelineRunRepo,
} from "../application/pipeline-run-repo";
import { emptyHistory, readHistories } from "./pipeline-run-history-reader";
import {
  listHeldVisits,
  setVisitConversation,
  setVisitTask,
} from "./pipeline-run-visit-links";
import {
  findRunStarterByTaskId,
  findVisitByConversationId,
  findVisitThreadAnchor,
} from "./pipeline-run-task-lookups";
import {
  lockPrunablePipelineRuns,
  selectPrunablePipelineRuns,
} from "./pipeline-run-pruning-queries";
import {
  listOpenRuns,
  lockScheduleOwner,
  lockSlackThreadOwner,
} from "./pipeline-run-owner-queries";
import type { PipelineRunEntity } from "../domain/pipeline-run-entity";
import type { NodeVisitEntity } from "../domain/node-visit-entity";
import {
  describeRunRow,
  laneEngineToRow,
  laneGroupEngineToRow,
  lanePatchToUpdate,
  readRunRow,
  runEntityToRow,
  runEntityToUpdate,
  runRowToEntity,
  visitEntityToRow,
  visitEntityToUpdate,
} from "./pipeline-run-row-mappers";

/**
 * Single-row reads throw a `<TABLE>_ROW_UNREADABLE` `PersistenceError` on a
 * row whose JSON doesn't read. Run lists log an unreadable run at `error`
 * and leave it out; `loadHistories` leaves out the history of a run with an
 * unreadable lane or visit, and `loadHistory` (which rerun, overrule and
 * advance act on) throws `PIPELINE_RUN_HISTORY_UNREADABLE` for it.
 */
export class DrizzlePipelineRunRepo implements PipelineRunRepo {
  constructor(private readonly logger: Logger = noopLogger) {}

  private readRuns(
    rows: readonly (typeof pipelineRuns.$inferSelect)[],
  ): PipelineRunEntity[] {
    return readRowsSkippingUnreadable(
      rows,
      readRunRow,
      this.logger,
      describeRunRow,
    );
  }

  async load(
    id: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<PipelineRunEntity | null> {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .select()
      .from(pipelineRuns)
      .where(eq(pipelineRuns.id, id))
      .limit(1);
    return row ? runRowToEntity(row) : null;
  }

  async loadMany(
    ids: readonly UuidV7[],
    dbExecutor?: DbExecutor,
  ): Promise<PipelineRunEntity[]> {
    if (ids.length === 0) {
      return [];
    }
    const rows = await (dbExecutor ?? getDb())
      .select()
      .from(pipelineRuns)
      .where(inArray(pipelineRuns.id, [...ids]));
    return this.readRuns(rows);
  }

  async lock(
    id: UuidV7,
    dbExecutor: DbExecutor,
  ): Promise<PipelineRunEntity | null> {
    const [row] = await dbExecutor
      .select()
      .from(pipelineRuns)
      .where(eq(pipelineRuns.id, id))
      .limit(1)
      .for("update");
    return row ? runRowToEntity(row) : null;
  }

  lockScheduleOwner(
    scheduleId: UuidV7,
    dbExecutor: DbExecutor,
  ): Promise<{ max: number; waiting: number } | null> {
    return lockScheduleOwner(scheduleId, dbExecutor);
  }

  listOpenByScheduleId(
    scheduleId: UuidV7,
    dbExecutor: DbExecutor,
  ): Promise<PipelineRunEntity[]> {
    return listOpenRuns(
      eq(pipelineRuns.startedByScheduleId, scheduleId),
      dbExecutor,
    );
  }

  lockSlackThreadOwner(
    slackThreadId: UuidV7,
    dbExecutor: DbExecutor,
  ): Promise<boolean> {
    return lockSlackThreadOwner(slackThreadId, dbExecutor);
  }

  listOpenBySlackThreadId(
    slackThreadId: UuidV7,
    dbExecutor: DbExecutor,
  ): Promise<PipelineRunEntity[]> {
    return listOpenRuns(
      eq(pipelineRuns.startedBySlackThreadId, slackThreadId),
      dbExecutor,
    );
  }

  async findLatestSucceededScheduledFor(
    scheduleId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<Date | null> {
    const [row] = await (dbExecutor ?? getDb())
      .select({ scheduledFor: pipelineRuns.scheduledFor })
      .from(pipelineRuns)
      .where(
        and(
          eq(pipelineRuns.startedByScheduleId, scheduleId),
          eq(pipelineRuns.status, "succeeded"),
          isNotNull(pipelineRuns.scheduledFor),
        ),
      )
      .orderBy(desc(pipelineRuns.scheduledFor))
      .limit(1);
    return row?.scheduledFor ?? null;
  }

  async create(
    run: PipelineRunEntity,
    dbExecutor?: DbExecutor,
  ): Promise<PipelineRunEntity> {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .insert(pipelineRuns)
      .values(runEntityToRow(run))
      .returning();
    return this.writtenRun(run.id, row, "PIPELINE_RUN_INSERT_FAILED");
  }

  async save(
    run: PipelineRunEntity,
    dbExecutor?: DbExecutor,
  ): Promise<PipelineRunEntity> {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .update(pipelineRuns)
      .set(runEntityToUpdate(run))
      .where(eq(pipelineRuns.id, run.id))
      .returning();
    return this.writtenRun(run.id, row, "PIPELINE_RUN_UPDATE_FAILED");
  }

  private writtenRun(
    id: UuidV7,
    row: typeof pipelineRuns.$inferSelect | undefined,
    code: string,
  ): PipelineRunEntity {
    if (!row) {
      throw new PersistenceError(`Failed to write pipeline run ${id}`, code);
    }
    return runRowToEntity(row);
  }

  async listByWorkItemAndPipelineGraphId(
    workItemId: WorkItemId,
    pipelineGraphId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<PipelineRunEntity[]> {
    const db = dbExecutor ?? getDb();
    const rows = await db
      .select()
      .from(pipelineRuns)
      .where(
        and(
          eq(pipelineRuns.workItemId, workItemId),
          eq(pipelineRuns.pipelineGraphId, pipelineGraphId),
        ),
      )
      .orderBy(desc(pipelineRuns.createdAt), desc(pipelineRuns.id));
    return this.readRuns(rows);
  }

  async deleteByWorkItemAndPipelineGraphId(
    workItemId: WorkItemId,
    pipelineGraphId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<UuidV7[]> {
    return await this.deleteRunsWhere(
      and(
        eq(pipelineRuns.workItemId, workItemId),
        eq(pipelineRuns.pipelineGraphId, pipelineGraphId),
      ),
      dbExecutor,
    );
  }

  async deleteByProjectId(
    projectId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<UuidV7[]> {
    return await this.deleteRunsWhere(
      eq(pipelineRuns.projectId, projectId),
      dbExecutor,
    );
  }

  private async deleteRunsWhere(
    where: SQL | undefined,
    dbExecutor?: DbExecutor,
  ): Promise<UuidV7[]> {
    const db = dbExecutor ?? getDb();
    return await db.transaction(async (tx) => {
      const runIds = (
        await tx.select({ id: pipelineRuns.id }).from(pipelineRuns).where(where)
      ).map((row) => row.id);
      if (runIds.length === 0) {
        return [];
      }
      const taskIds = (
        await tx
          .select({ taskId: nodeVisits.taskId })
          .from(nodeVisits)
          .where(inArray(nodeVisits.pipelineRunId, runIds))
      ).flatMap((row) => (row.taskId ? [row.taskId as UuidV7] : []));
      await tx.delete(pipelineRuns).where(inArray(pipelineRuns.id, runIds));
      return [...new Set(taskIds)];
    });
  }

  async listPrunable(
    endedBefore: Date,
    limit: number,
    dbExecutor?: DbExecutor,
  ) {
    return await selectPrunablePipelineRuns(
      endedBefore,
      limit,
      dbExecutor ?? getDb(),
    );
  }

  lockPrunable: PipelineRunRepo["lockPrunable"] = lockPrunablePipelineRuns;

  async deleteMany(ids: readonly UuidV7[], dbExecutor: DbExecutor) {
    if (ids.length === 0) {
      return 0;
    }
    const rows = await dbExecutor
      .delete(pipelineRuns)
      .where(inArray(pipelineRuns.id, [...ids]))
      .returning({ id: pipelineRuns.id });
    return rows.length;
  }

  async findRunIdByTaskId(taskId: UuidV7, dbExecutor?: DbExecutor) {
    const [row] = await (dbExecutor ?? getDb())
      .select({ pipelineRunId: tasks.pipelineRunId })
      .from(tasks)
      .where(eq(tasks.id, taskId))
      .limit(1);
    return (row?.pipelineRunId as UuidV7 | null | undefined) ?? null;
  }

  findRunStarterByTaskId = findRunStarterByTaskId;

  findVisitByConversationId = findVisitByConversationId;

  findVisitThreadAnchor = findVisitThreadAnchor;

  async findNodeIdByTaskRunId(
    taskRunId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<{ pipelineRunId: UuidV7; nodeId: string } | null> {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .select({
        pipelineRunId: nodeVisits.pipelineRunId,
        nodeId: nodeVisits.nodeId,
      })
      .from(taskRuns)
      .innerJoin(nodeVisits, eq(nodeVisits.taskId, taskRuns.taskId))
      .where(eq(taskRuns.id, taskRunId))
      .limit(1);
    return row
      ? { pipelineRunId: row.pipelineRunId as UuidV7, nodeId: row.nodeId }
      : null;
  }

  async loadHistory(
    pipelineRunId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<PipelineRunHistory> {
    const { histories, unreadable } = await readHistories(
      [pipelineRunId],
      dbExecutor ?? getDb(),
      this.logger,
    );
    const reason = unreadable.get(pipelineRunId);
    if (reason !== undefined) {
      throw new PersistenceError(
        `pipeline run ${pipelineRunId}'s history is unreadable: ${reason}`,
        "PIPELINE_RUN_HISTORY_UNREADABLE",
      );
    }
    return histories.get(pipelineRunId) ?? emptyHistory();
  }

  async loadHistories(
    pipelineRunIds: readonly UuidV7[],
    dbExecutor?: DbExecutor,
  ): Promise<Map<UuidV7, PipelineRunHistory>> {
    const { histories, unreadable } = await readHistories(
      pipelineRunIds,
      dbExecutor ?? getDb(),
      this.logger,
    );
    for (const [pipelineRunId, reason] of unreadable) {
      this.logger.error(
        { table: "pipeline_runs", pipelineRunId, reason },
        "Pipeline run history is unreadable; skipping it",
      );
      histories.delete(pipelineRunId);
    }
    return histories;
  }

  async insertVisit(
    visit: NodeVisitEntity,
    dbExecutor?: DbExecutor,
  ): Promise<void> {
    const db = dbExecutor ?? getDb();
    await db.insert(nodeVisits).values(visitEntityToRow(visit));
  }

  async updateVisit(
    visit: NodeVisitEntity,
    dbExecutor?: DbExecutor,
  ): Promise<void> {
    const db = dbExecutor ?? getDb();
    await db
      .update(nodeVisits)
      .set(visitEntityToUpdate(visit))
      .where(eq(nodeVisits.id, visit.id));
  }

  async insertLaneGroup(
    pipelineRunId: UuidV7,
    group: LaneGroup,
    groupLanes: readonly Lane[],
    dbExecutor?: DbExecutor,
  ): Promise<void> {
    const db = dbExecutor ?? getDb();
    await db
      .insert(laneGroups)
      .values(laneGroupEngineToRow(pipelineRunId, group));
    if (groupLanes.length > 0) {
      await db.insert(lanes).values(groupLanes.map(laneEngineToRow));
    }
  }

  async insertLane(lane: Lane, dbExecutor?: DbExecutor): Promise<void> {
    const db = dbExecutor ?? getDb();
    await db.insert(lanes).values(laneEngineToRow(lane));
  }

  async updateLaneGroup(
    groupId: UuidV7,
    patch: LaneGroupPatch,
    dbExecutor?: DbExecutor,
  ): Promise<void> {
    const db = dbExecutor ?? getDb();
    await db
      .update(laneGroups)
      .set({ status: patch.status, laneCount: patch.laneCount })
      .where(eq(laneGroups.id, groupId));
  }

  async updateLane(
    laneId: UuidV7,
    patch: LanePatch,
    dbExecutor?: DbExecutor,
  ): Promise<void> {
    const db = dbExecutor ?? getDb();
    await db
      .update(lanes)
      .set(lanePatchToUpdate(patch))
      .where(eq(lanes.id, laneId));
  }

  setVisitTask = setVisitTask;

  setVisitConversation = setVisitConversation;

  listHeldVisits = listHeldVisits;
}
