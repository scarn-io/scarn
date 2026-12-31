/**
 * Run attempts in the repo: a run with no attempt rows reads as one attempt,
 * and starting an attempt writes the previous one's snapshot and its own row.
 */
import { beforeAll, describe, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { pipelineRunAttempts } from "@/lib/db/schema";
import type {
  AttemptSnapshot,
  NewAttempt,
} from "@/pipeline-executions/pipeline-run/domain/engine/types";
import { NodeVisitEntity } from "@/pipeline-executions/pipeline-run/domain/node-visit-entity";
import { PipelineRunEntity } from "@/pipeline-executions/pipeline-run/domain/pipeline-run-entity";
import { DrizzlePipelineRunRepo } from "@/pipeline-executions/pipeline-run/infra/drizzle-pipeline-run-repo";
import {
  createRunsProject,
  seedPipeline,
  seedVisit,
} from "../../project-runs/integration/project-runs-test-support";
import v1RunAttempt from "../fixtures/v1-run-attempt.json";

const repo = new DrizzlePipelineRunRepo();
const STARTED_AT = new Date("2026-06-15T12:00:00.000Z");
const SECOND_AT = "2026-06-15T13:00:00.000Z";
const THIRD_AT = "2026-06-15T14:00:00.000Z";

const failedSnapshot: AttemptSnapshot = {
  status: "failed",
  endNodeId: "end",
  cancelledByUserId: null,
  completedAt: "2026-06-15T12:30:00.000Z",
  error: v1RunAttempt.errorJson,
  output: null,
  lanes: v1RunAttempt.lanesJson as AttemptSnapshot["lanes"],
};

const succeededSnapshot: AttemptSnapshot = {
  ...failedSnapshot,
  status: "succeeded",
  error: null,
  output: v1RunAttempt.outputJson,
  lanes: { laneGroups: {}, lanes: {} },
};

const codeThrownBy = async (run: () => Promise<unknown>): Promise<unknown> => {
  try {
    await run();
    return null;
  } catch (error: unknown) {
    return (error as { code?: unknown }).code;
  }
};

describe("run attempts", () => {
  const userId = createUuidV7();
  let newRun: (startedAt?: Date | null) => Promise<PipelineRunEntity>;

  beforeAll(async () => {
    const { projectId } = await createRunsProject();
    const pipeline = await seedPipeline(projectId, "Run attempts");
    newRun = async (startedAt = STARTED_AT) =>
      await repo.create(
        PipelineRunEntity.create({
          projectId,
          workItemId: null,
          pipelineGraphId: pipeline.id,
          pipelineGraphVersionId: pipeline.versionId,
          status: "active",
          inputJson: {},
          triggeredByUserId: userId,
          startedAt,
        }),
      );
  });

  const attemptsOf = async (runId: UuidV7) =>
    (await repo.loadHistory(runId)).attempts;

  const onlyAttemptOf = async (runId: UuidV7) => {
    const [attempt, ...others] = await attemptsOf(runId);
    if (!attempt || others.length > 0) {
      throw new Error(`run ${runId} doesn't have exactly one attempt`);
    }
    return attempt;
  };

  test("a run with no attempt rows reads as one attempt", async () => {
    const run = await newRun();

    expect(run.attemptNumber).toBe(1);
    expect(await attemptsOf(run.id)).toEqual([
      {
        number: 1,
        kind: "start",
        fromVisitId: null,
        startedByUserId: userId,
        startedAt: STARTED_AT.toISOString(),
        snapshot: null,
      },
    ]);
  });

  test("a held run's attempt starts when the run was created", async () => {
    const run = await newRun(null);

    expect((await onlyAttemptOf(run.id)).startedAt).toBe(
      run.createdAt?.toISOString() ?? "",
    );
  });

  test("each new attempt records how the previous one ended", async () => {
    const run = await newRun();
    const untouched = await newRun();
    const visitId = await seedVisit({
      runId: run.id,
      nodeId: "review",
      nodeKind: "step",
      status: "failed",
    });
    const first = await onlyAttemptOf(run.id);
    const second: NewAttempt = {
      number: 2,
      kind: "rerun",
      fromVisitId: visitId,
      startedByUserId: userId,
      startedAt: SECOND_AT,
    };
    const third: NewAttempt = {
      ...second,
      number: 3,
      kind: "overrule",
      startedAt: THIRD_AT,
    };

    await getDb().transaction(async (tx) => {
      await repo.writeAttemptSnapshot(run.id, first, failedSnapshot, tx);
      await repo.insertAttempt(run.id, second, tx);
    });
    expect(await attemptsOf(run.id)).toEqual([
      { ...first, snapshot: failedSnapshot },
      { ...second, snapshot: null },
    ]);

    await repo.writeAttemptSnapshot(run.id, second, succeededSnapshot);
    await repo.insertAttempt(run.id, third);

    const histories = await repo.loadHistories([run.id, untouched.id]);
    expect(histories.get(run.id)?.attempts).toEqual([
      { ...first, snapshot: failedSnapshot },
      { ...second, snapshot: succeededSnapshot },
      { ...third, snapshot: null },
    ]);
    expect(histories.get(untouched.id)?.attempts).toHaveLength(1);
  });

  test("an attempt's snapshot is written once", async () => {
    const run = await newRun();
    const first = await onlyAttemptOf(run.id);
    await repo.writeAttemptSnapshot(run.id, first, failedSnapshot);

    expect(
      await codeThrownBy(() =>
        repo.writeAttemptSnapshot(run.id, first, succeededSnapshot),
      ),
    ).toBe("PIPELINE_RUN_ATTEMPT_SNAPSHOT_EXISTS");
    expect((await onlyAttemptOf(run.id)).snapshot).toEqual(failedSnapshot);
  });

  test("an unreadable attempt makes the run's history unreadable", async () => {
    const run = await newRun();
    const first = await onlyAttemptOf(run.id);
    await repo.writeAttemptSnapshot(run.id, first, failedSnapshot);
    await getDb()
      .update(pipelineRunAttempts)
      .set({ schemaVersion: 99 })
      .where(
        and(
          eq(pipelineRunAttempts.pipelineRunId, run.id),
          eq(pipelineRunAttempts.number, 1),
        ),
      );

    expect(await codeThrownBy(() => repo.loadHistory(run.id))).toBe(
      "PIPELINE_RUN_HISTORY_UNREADABLE",
    );
    expect((await repo.loadHistories([run.id])).size).toBe(0);
  });

  test("a run's attempt number and a visit's attempt columns round-trip", async () => {
    const run = await newRun();
    const saved = await repo.save(
      run.withPatch({ attemptNumber: 2 }, STARTED_AT),
    );
    expect(saved.attemptNumber).toBe(2);
    expect((await repo.load(run.id))?.toRunInfo().attemptNumber).toBe(2);

    const visitId = await seedVisit({
      runId: run.id,
      nodeId: "review",
      nodeKind: "step",
      status: "failed",
    });
    const [visit] = (await repo.loadHistory(run.id)).visits;
    if (!visit) {
      throw new Error("the seeded visit is missing");
    }
    expect(visit.toEngineVisit()).toMatchObject({
      id: visitId,
      attemptNumber: 1,
      supersededInAttempt: null,
      statusBeforeSuperseded: null,
    });

    await repo.updateVisit(
      visit.withPatch({
        status: "superseded",
        supersededInAttempt: 2,
        statusBeforeSuperseded: "failed",
      }),
    );
    const nextVisitId = createUuidV7();
    await repo.insertVisit(
      NodeVisitEntity.fromEngineVisit(run.id, {
        ...visit.toEngineVisit(),
        id: nextVisitId,
        attemptNumber: 2,
      }),
    );

    const { visits } = await repo.loadHistory(run.id);
    const byId = new Map(
      visits.map((entry) => [entry.id as string, entry.toEngineVisit()]),
    );
    expect(byId.get(visitId)).toMatchObject({
      status: "superseded",
      attemptNumber: 1,
      supersededInAttempt: 2,
      statusBeforeSuperseded: "failed",
    });
    expect(byId.get(nextVisitId)).toMatchObject({
      attemptNumber: 2,
      supersededInAttempt: null,
      statusBeforeSuperseded: null,
    });
  });
});
