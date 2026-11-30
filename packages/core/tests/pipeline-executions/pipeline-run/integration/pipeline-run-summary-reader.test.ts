/**
 * `DrizzlePipelineRunSummaryReader` reads each run's own columns and its
 * visits, each with its Task's latest run status (liveness overlay applied
 * at the reader's clock) and its stored error's name and message.
 */
import { beforeAll, describe, expect } from "bun:test";
import {
  createUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import { DrizzlePipelineRunSummaryReader } from "@scarn/core/pipeline-executions/pipeline-run/infra/drizzle-pipeline-run-summary-reader";
import { getDb } from "@/lib/db";
import { nodeVisits, pipelineRuns, taskRuns } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { concurrentTest, fixedTimeProvider } from "tests/utils";
import {
  at,
  createRunsProject,
  seedPipeline,
  seedRun,
  seedTask,
  seedVisit,
  seedWorkItem,
} from "../../project-runs/integration/project-runs-test-support";

const NOW = at(30);
const reader = new DrizzlePipelineRunSummaryReader(fixedTimeProvider(NOW));

const insertTaskRun = async (input: {
  taskId: UuidV7;
  projectId: UuidV7;
  workItemId: UuidV7;
  number: number;
  status: "running" | "failed" | "succeeded";
  leaseExpiresAt?: Date | null;
  executionDeadlineAt?: Date | null;
}) => {
  await getDb()
    .insert(taskRuns)
    .values({
      id: createUuidV7(),
      taskId: input.taskId,
      number: input.number,
      reason: input.number === 1 ? "initial" : "retry",
      projectId: input.projectId,
      workItemId: input.workItemId,
      status: input.status,
      leaseExpiresAt: input.leaseExpiresAt ?? null,
      executionDeadlineAt: input.executionDeadlineAt ?? null,
      startedAt: at(0),
    });
};

describe("pipeline run summary reader", () => {
  let runId: UuidV7;
  let otherRunId: UuidV7;
  let automationRunId: UuidV7;
  const visitIds = {} as Record<
    "retried" | "lapsed" | "timedOut" | "failed" | "noName",
    UuidV7
  >;
  let ownerUserId: UuidV7;

  beforeAll(async () => {
    const { projectId, owner } = await createRunsProject();
    ownerUserId = owner.userId as UuidV7;
    const pipeline = await seedPipeline(projectId);
    const { id: workItemId } = await seedWorkItem({ projectId });
    runId = await seedRun({
      projectId,
      pipeline,
      workItemId,
      status: "active",
      minute: 1,
      triggeredByUserId: owner.userId,
      error: { name: "Run.Name", message: "run message" },
    });
    const stepTask = async (minute: number) =>
      await seedTask({ projectId, workItemId, status: "running", minute });
    const retried = await stepTask(1);
    await insertTaskRun({
      taskId: retried,
      projectId,
      workItemId,
      number: 1,
      status: "failed",
    });
    await insertTaskRun({
      taskId: retried,
      projectId,
      workItemId,
      number: 2,
      status: "running",
      leaseExpiresAt: at(60),
    });
    visitIds.retried = await seedVisit({
      runId,
      nodeId: "build",
      nodeKind: "step",
      status: "active",
      taskId: retried,
      minute: 1,
    });
    const lapsed = await stepTask(2);
    await insertTaskRun({
      taskId: lapsed,
      projectId,
      workItemId,
      number: 1,
      status: "running",
      leaseExpiresAt: at(10),
    });
    visitIds.lapsed = await seedVisit({
      runId,
      nodeId: "lint",
      nodeKind: "step",
      status: "active",
      taskId: lapsed,
      minute: 2,
    });
    const timedOut = await stepTask(3);
    await insertTaskRun({
      taskId: timedOut,
      projectId,
      workItemId,
      number: 1,
      status: "running",
      leaseExpiresAt: at(10),
      executionDeadlineAt: at(10),
    });
    visitIds.timedOut = await seedVisit({
      runId,
      nodeId: "lint",
      nodeKind: "step",
      status: "active",
      taskId: timedOut,
      minute: 3,
    });
    visitIds.failed = await seedVisit({
      runId,
      nodeId: "build",
      nodeKind: "step",
      status: "failed",
      error: { name: "Build.Broken", message: "tsc exited with 2" },
      minute: 4,
    });
    visitIds.noName = await seedVisit({
      runId,
      nodeId: "ask",
      nodeKind: "wait",
      status: "waiting",
      minute: 5,
    });
    await getDb()
      .update(nodeVisits)
      .set({ errorJson: { message: "only a message" } })
      .where(eq(nodeVisits.id, visitIds.noName));

    otherRunId = await seedRun({
      projectId,
      pipeline,
      workItemId,
      status: "succeeded",
      endNodeId: "done",
      minute: 2,
    });
    automationRunId = await seedRun({
      projectId,
      pipeline,
      workItemId,
      status: "failed",
      minute: 3,
    });
    await getDb()
      .update(pipelineRuns)
      .set({ errorJson: "a bare string" })
      .where(eq(pipelineRuns.id, automationRunId));
  });

  concurrentTest(
    "reads each visit with its latest run's effective status and error",
    async () => {
      const runs = await reader.loadMany([runId]);
      const run = runs.get(runId);

      expect(run).toMatchObject({
        id: runId,
        status: "active",
        endNodeId: null,
        error: { name: "Run.Name", message: "run message" },
        triggeredByUserId: ownerUserId,
        startedByAutomationId: null,
        createdAt: at(1),
      });
      expect(
        run?.visits.map((visit) => [
          visit.id,
          visit.nodeId,
          visit.nodeKind,
          visit.status,
          visit.error,
          visit.latestTaskRunStatus,
        ]),
      ).toEqual([
        [visitIds.retried, "build", "step", "active", null, "running"],
        [visitIds.lapsed, "lint", "step", "active", null, "abandoned"],
        [visitIds.timedOut, "lint", "step", "active", null, "timeout"],
        [
          visitIds.failed,
          "build",
          "step",
          "failed",
          { name: "Build.Broken", message: "tsc exited with 2" },
          null,
        ],
        [
          visitIds.noName,
          "ask",
          "wait",
          "waiting",
          { name: "", message: "only a message" },
          null,
        ],
      ]);
    },
  );

  concurrentTest(
    "reads several runs at once and leaves out unknown ids",
    async () => {
      const unknown = createUuidV7();
      const runs = await reader.loadMany([
        runId,
        otherRunId,
        automationRunId,
        unknown,
      ]);

      expect([...runs.keys()].sort()).toEqual(
        [runId, otherRunId, automationRunId].sort(),
      );
      expect(runs.get(otherRunId)).toMatchObject({
        status: "succeeded",
        endNodeId: "done",
        error: null,
        visits: [],
      });
      expect(runs.get(automationRunId)?.error).toBeNull();
    },
  );

  concurrentTest("reads nothing for no ids", async () => {
    expect((await reader.loadMany([])).size).toBe(0);
  });
});
