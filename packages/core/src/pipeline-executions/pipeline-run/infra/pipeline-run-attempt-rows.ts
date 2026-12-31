import { asc, eq, inArray, isNull } from "drizzle-orm";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { pipelineRunAttempts, pipelineRuns } from "@scarn/core/lib/db/schema";
import type { StoredReadResult } from "@scarn/core/lib/db/stored-json";
import { PersistenceError } from "@scarn/core/lib/errors";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import {
  CURRENT_RUN_ATTEMPT_SCHEMA_VERSION,
  readStoredRunAttempt,
} from "../contracts/pipeline-run-attempt-stored";
import type {
  AttemptSnapshot,
  NewAttempt,
  RunAttempt,
} from "../domain/engine/types";

/**
 * The `pipeline_run_attempts` rows of a run. Attempt 1 has no row until
 * attempt 2 starts, so {@link selectRunAttempts} builds it from the run.
 */

type RunAttemptRow = typeof pipelineRunAttempts.$inferSelect;

export const readRunAttemptRow = (
  row: RunAttemptRow,
): StoredReadResult<RunAttempt> => {
  const read = readStoredRunAttempt(row.schemaVersion, row);
  if (!read.success) {
    return read;
  }
  const attempt: NewAttempt = {
    number: row.number,
    kind: row.kind,
    fromVisitId: row.fromVisitId,
    startedByUserId: row.startedByUserId,
    startedAt: row.startedAt.toISOString(),
  };
  if (row.status === null) {
    return { success: true, value: { ...attempt, snapshot: null } };
  }
  const { error, output, lanes } = read.value;
  if (lanes === null) {
    return { success: false, reason: "a snapshot has no lanes_json" };
  }
  return {
    success: true,
    value: {
      ...attempt,
      snapshot: {
        status: row.status,
        endNodeId: row.endNodeId,
        cancelledByUserId: row.cancelledByUserId,
        completedAt: row.completedAt?.toISOString() ?? null,
        error,
        output,
        lanes,
      },
    },
  };
};

/** The log fields that identify a skipped attempt row. */
export const describeRunAttemptRow = (row: RunAttemptRow) => ({
  table: "pipeline_run_attempts",
  pipelineRunId: row.pipelineRunId,
  attemptNumber: row.number,
  schemaVersion: row.schemaVersion,
});

/** A run's attempt rows, oldest first, or its first attempt when it has none. */
export type SelectedRunAttempts = {
  pipelineRunId: UuidV7;
  rows: RunAttemptRow[];
  firstAttempt: RunAttempt;
};

export const selectRunAttempts = async (
  pipelineRunIds: readonly UuidV7[],
  db: DbExecutor,
): Promise<SelectedRunAttempts[]> => {
  const joined = await db
    .select({
      pipelineRunId: pipelineRuns.id,
      triggeredByUserId: pipelineRuns.triggeredByUserId,
      startedAt: pipelineRuns.startedAt,
      createdAt: pipelineRuns.createdAt,
      attempt: pipelineRunAttempts,
    })
    .from(pipelineRuns)
    .leftJoin(
      pipelineRunAttempts,
      eq(pipelineRunAttempts.pipelineRunId, pipelineRuns.id),
    )
    .where(inArray(pipelineRuns.id, [...pipelineRunIds]))
    .orderBy(asc(pipelineRuns.id), asc(pipelineRunAttempts.number));
  const byRunId = new Map<string, SelectedRunAttempts>();
  for (const row of joined) {
    const selected = byRunId.get(row.pipelineRunId) ?? {
      pipelineRunId: row.pipelineRunId as UuidV7,
      rows: [],
      firstAttempt: {
        number: 1,
        kind: "start",
        fromVisitId: null,
        startedByUserId: row.triggeredByUserId,
        startedAt: (row.startedAt ?? row.createdAt).toISOString(),
        snapshot: null,
      },
    };
    if (row.attempt) {
      selected.rows.push(row.attempt);
    }
    byRunId.set(row.pipelineRunId, selected);
  }
  return [...byRunId.values()];
};

const attemptToRow = (pipelineRunId: UuidV7, attempt: NewAttempt) => ({
  pipelineRunId,
  number: attempt.number,
  kind: attempt.kind,
  fromVisitId: attempt.fromVisitId,
  startedByUserId: attempt.startedByUserId,
  startedAt: new Date(attempt.startedAt),
  schemaVersion: CURRENT_RUN_ATTEMPT_SCHEMA_VERSION,
});

const snapshotToUpdate = (snapshot: AttemptSnapshot) => ({
  status: snapshot.status,
  endNodeId: snapshot.endNodeId,
  cancelledByUserId: snapshot.cancelledByUserId,
  completedAt:
    snapshot.completedAt === null ? null : new Date(snapshot.completedAt),
  errorJson: snapshot.error,
  outputJson: snapshot.output,
  lanesJson: snapshot.lanes,
  schemaVersion: CURRENT_RUN_ATTEMPT_SCHEMA_VERSION,
});

export const insertAttempt = async (
  pipelineRunId: UuidV7,
  attempt: NewAttempt,
  dbExecutor?: DbExecutor,
): Promise<void> => {
  await (dbExecutor ?? getDb())
    .insert(pipelineRunAttempts)
    .values(attemptToRow(pipelineRunId, attempt));
};

export const writeAttemptSnapshot = async (
  pipelineRunId: UuidV7,
  attempt: NewAttempt,
  snapshot: AttemptSnapshot,
  dbExecutor?: DbExecutor,
): Promise<void> => {
  const update = snapshotToUpdate(snapshot);
  const written = await (dbExecutor ?? getDb())
    .insert(pipelineRunAttempts)
    .values({ ...attemptToRow(pipelineRunId, attempt), ...update })
    .onConflictDoUpdate({
      target: [pipelineRunAttempts.pipelineRunId, pipelineRunAttempts.number],
      set: update,
      setWhere: isNull(pipelineRunAttempts.status),
    })
    .returning({ number: pipelineRunAttempts.number });
  if (written.length === 0) {
    throw new PersistenceError(
      `Attempt ${String(attempt.number)} of pipeline run ${pipelineRunId} already has a snapshot`,
      "PIPELINE_RUN_ATTEMPT_SNAPSHOT_EXISTS",
    );
  }
};
