/** The queries run admission makes about the rows that own runs. */
import { and, asc, eq, inArray, type SQL } from "drizzle-orm";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  automationSchedules,
  pipelineRuns,
} from "@scarn/core/lib/db/schema";
import type { PipelineRunEntity } from "../domain/pipeline-run-entity";
import { runRowToEntity } from "./pipeline-run-row-mappers";
import {
  findEventRuleAdmissionOwner,
  lockEventRuleAdmission,
  readEventRuleAdmissionLimit,
} from "./event-rule-admission-queries";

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

/** Takes the mutex of the rule's admission `scope`; the rule's `max`/`waiting`, or null. */
export const lockEventRuleOwner = async (
  eventRuleId: UuidV7,
  scope: string,
  dbExecutor: DbExecutor,
): Promise<{ max: number; waiting: number } | null> => {
  const owner = await findEventRuleAdmissionOwner(
    eventRuleId,
    scope,
    dbExecutor,
  );
  if (!owner) return null;
  await lockEventRuleAdmission(owner, dbExecutor);
  return readEventRuleAdmissionLimit(owner, dbExecutor);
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

/** The rule's open runs in its admission `scope`, oldest first. */
export const listOpenByEventRuleId = (
  eventRuleId: UuidV7,
  scope: string,
  dbExecutor: DbExecutor,
): Promise<PipelineRunEntity[]> =>
  listOpenRuns(
    and(
      eq(pipelineRuns.startedByEventRuleId, eventRuleId),
      eq(pipelineRuns.admissionScope, scope),
    ) as SQL,
    dbExecutor,
  );
