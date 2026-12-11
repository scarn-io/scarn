/** The queries run admission makes about the rows that own runs. */
import { and, asc, eq, inArray, type SQL } from "drizzle-orm";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  automationSchedules,
  pipelineRuns,
  slackThreads,
} from "@scarn/core/lib/db/schema";
import type { PipelineRunEntity } from "../domain/pipeline-run-entity";
import { runRowToEntity } from "./pipeline-run-row-mappers";

/** `SELECT … FOR UPDATE` on the schedule; its `max`/`waiting`, or null. */
export const lockScheduleOwner = async (
  scheduleId: UuidV7,
  dbExecutor: DbExecutor,
): Promise<{ max: number; waiting: number } | null> => {
  const [row] = await dbExecutor
    .select({
      max: automationSchedules.concurrencyMax,
      waiting: automationSchedules.concurrencyWaiting,
    })
    .from(automationSchedules)
    .where(eq(automationSchedules.id, scheduleId))
    .limit(1)
    .for("update");
  return row ?? null;
};

/** `SELECT … FOR UPDATE` on the Slack thread; whether it exists. */
export const lockSlackThreadOwner = async (
  slackThreadId: UuidV7,
  dbExecutor: DbExecutor,
): Promise<boolean> => {
  const [row] = await dbExecutor
    .select({ id: slackThreads.id })
    .from(slackThreads)
    .where(eq(slackThreads.id, slackThreadId))
    .limit(1)
    .for("update");
  return row !== undefined;
};

/** The open (started or held) runs `owned` matches, oldest first. */
export const listOpenRuns = async (
  owned: SQL,
  dbExecutor: DbExecutor,
): Promise<PipelineRunEntity[]> =>
  (
    await dbExecutor
      .select()
      .from(pipelineRuns)
      .where(and(owned, inArray(pipelineRuns.status, ["active", "waiting"])))
      .orderBy(asc(pipelineRuns.createdAt), asc(pipelineRuns.id))
  ).map(runRowToEntity);
