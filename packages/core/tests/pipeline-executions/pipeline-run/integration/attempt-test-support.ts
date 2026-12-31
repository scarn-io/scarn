import { expect } from "bun:test";
import { asc, eq } from "drizzle-orm";
import type { UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import {
  nodeVisits,
  pipelineRunAttempts,
  pipelineRuns,
  tasks,
} from "@/lib/db/schema";
import type { VisitStatus } from "@/pipeline-executions/pipeline-run/domain/engine/types";
import { createOverruleHarness } from "./overrule-test-support";

export const STARTED_AT = "2026-06-01T09:00:00.000Z";
export const SETTLED_AT = "2026-06-01T09:10:00.000Z";
export const SECOND_AT = "2026-06-01T09:20:00.000Z";
export const SECOND_SETTLED_AT = "2026-06-01T09:30:00.000Z";
export const THIRD_AT = "2026-06-01T09:40:00.000Z";

/** A visit row's attempt columns when no attempt superseded it. */
export const kept = { supersededInAttempt: null, statusBeforeSuperseded: null };

/** A visit row of attempt 1 that attempt 2 superseded. */
export const supersededInTwo = (statusBeforeSuperseded: VisitStatus) => ({
  status: "superseded" as const,
  attemptNumber: 1,
  supersededInAttempt: 2,
  statusBeforeSuperseded,
});

/** Overrules a `forkDocument` run's `pick` onto both its routes. */
export const takeBoth = {
  routes: [
    { kind: "route" as const, index: 0 },
    { kind: "route" as const, index: 1 },
  ],
  reason: "Both sides need the change",
};

/**
 * An overrule harness plus the other calls that start an attempt, cancelling
 * a run, and a run's stored rows.
 */
export const createAttemptHarness = (name: string) => {
  const overruleHarness = createOverruleHarness(name);
  const { harness, headers } = overruleHarness;

  const rerun = (executionId: UuidV7, visitId: UuidV7, as = headers()) =>
    harness
      .visitRoutes(executionId, visitId)
      .rerun.post(undefined, { headers: as });

  const steer = (
    executionId: UuidV7,
    visitId: UuidV7,
    body: string,
    as = headers(),
  ) =>
    harness
      .visitRoutes(executionId, visitId)
      .messages.post({ body }, { headers: as });

  const cancel = (executionId: UuidV7) =>
    harness.apiClient.api["pipeline-executions"]({
      pipelineExecutionId: executionId,
    }).cancel.put(undefined, { headers: headers() });

  const completeNext = async (
    workItemId: string,
    result?: Parameters<typeof harness.complete>[2],
  ) =>
    await harness.complete(
      await harness.claimOne(workItemId),
      "succeeded",
      result,
    );

  /** A `forkDocument` run that took only `left` and succeeded at `SETTLED_AT`. */
  const startLeftOnlyRun = async () => {
    harness.setTime(STARTED_AT);
    const started = await harness.startRun(overruleHarness.forkDocument());
    await completeNext(started.workItemId, { left: true, right: false });
    harness.setTime(SETTLED_AT);
    await completeNext(started.workItemId);
    const settled = await harness.getRun(started.executionId);
    expect(settled.runStatus).toBe("succeeded");
    const [group] = settled.laneGroups;
    const [lane] = settled.lanes;
    if (!group || !lane) {
      throw new Error("Expected pick to spawn a lane");
    }
    return {
      ...started,
      settled,
      group,
      lane,
      pick: harness.visitOf(settled, "pick"),
    };
  };

  /** The run's rows: itself, its attempts, its visits and its Tasks, oldest first. */
  const storedRun = async (executionId: UuidV7) => {
    const db = getDb();
    const [runs, attempts, visits, runTasks] = await Promise.all([
      db.select().from(pipelineRuns).where(eq(pipelineRuns.id, executionId)),
      db
        .select()
        .from(pipelineRunAttempts)
        .where(eq(pipelineRunAttempts.pipelineRunId, executionId))
        .orderBy(asc(pipelineRunAttempts.number)),
      db
        .select()
        .from(nodeVisits)
        .where(eq(nodeVisits.pipelineRunId, executionId))
        .orderBy(asc(nodeVisits.id)),
      db
        .select()
        .from(tasks)
        .where(eq(tasks.pipelineRunId, executionId))
        .orderBy(asc(tasks.id)),
    ]);
    const [run] = runs;
    if (!run) {
      throw new Error(`Expected run ${executionId}`);
    }
    return { run, attempts, visits, tasks: runTasks };
  };

  /** Each visit's node, status and attempt columns. */
  const visitAttempts = (stored: Awaited<ReturnType<typeof storedRun>>) =>
    stored.visits.map((visit) => ({
      nodeId: visit.nodeId,
      status: visit.status,
      attemptNumber: visit.attemptNumber,
      supersededInAttempt: visit.supersededInAttempt,
      statusBeforeSuperseded: visit.statusBeforeSuperseded,
    }));

  return {
    ...overruleHarness,
    rerun,
    steer,
    cancel,
    completeNext,
    startLeftOnlyRun,
    storedRun,
    visitAttempts,
  };
};
