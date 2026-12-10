import { describe, expect } from "bun:test";
import { nthRun } from "tests/tasks/task/task-run-sequence";
import { eq } from "drizzle-orm";
import { concurrentTest, fixedTimeProvider } from "tests/utils";
import { getDb } from "@/lib/db";
import { projects, taskRuns } from "@/lib/db/schema";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { DrizzleTaskRunRepo } from "@/tasks/task-run/infra/drizzle-task-run-repo";
import type { TaskRunEntity } from "@/tasks/task-run/domain/task-run-entity";
import { TaskEntity } from "@/tasks/task/domain/task-entity";
import { DrizzleTaskRepo } from "@/tasks/task/infra/drizzle-task-repo";
import {
  agentTaskInstructionColumns,
  seedTaskPrerequisites,
} from "tests/lib/db/seed-task-prerequisites";

const NOW = new Date("2026-06-15T12:00:00.000Z");

type TaskSeedTarget = {
  projectId: UuidV7;
  workItemId: UuidV7;
};

const seedProjectAndTaskPrerequisites = async (
  label: string,
): Promise<TaskSeedTarget> => {
  const db = getDb();
  const projectId = createUuidV7();
  await db.insert(projects).values({
    id: projectId,
    name: `task-run summaries test project ${label}`,
    slug: `task-run-summaries-${label}-${crypto.randomUUID()}`,
    gitUrl: "https://github.com/example/test-project.git",
    createdByUserId: createUuidV7(),
    orgId: createUuidV7(),
  });
  const { workItemId } = await seedTaskPrerequisites(projectId, db);
  return { projectId, workItemId };
};

const taskRepo = new DrizzleTaskRepo();

describe("DrizzleTaskRunRepo listSummariesByTaskId", () => {
  const repo = new DrizzleTaskRunRepo(fixedTimeProvider(NOW));

  const createTaskWithRuns = async (
    target: TaskSeedTarget,
    runCount: number,
    previousTaskId: UuidV7 | null = null,
  ) => {
    const task = await taskRepo.create(
      TaskEntity.create({
        projectId: target.projectId,
        workItemId: target.workItemId,
        ...agentTaskInstructionColumns,
        status: "queued",
        inputJson: { large: "x".repeat(1000) },
        previousTaskId,
        createdAt: NOW,
      }),
    );
    const runs: TaskRunEntity[] = [];
    for (let number = 1; number <= runCount; number += 1) {
      runs.push(
        await repo.create(
          nthRun(task, number, "retry", {
            status: number === runCount ? "queued" : "failed",
            now: NOW,
          }),
        ),
      );
    }
    return { task, runs };
  };

  concurrentTest(
    "returns only run columns, oldest first, with each run's predecessor",
    async () => {
      const target = await seedProjectAndTaskPrerequisites("summaries-lean");
      const earlier = await createTaskWithRuns(target, 2);
      const { task, runs } = await createTaskWithRuns(
        target,
        3,
        earlier.task.id,
      );

      const summaries = await repo.listSummariesByTaskId(task.id);

      expect(summaries.map((run) => run.attempt)).toEqual([1, 2, 3]);
      expect(summaries.map((run) => run.previousTaskRunId)).toEqual([
        earlier.runs[1]?.id ?? null,
        runs[0]?.id ?? null,
        runs[1]?.id ?? null,
      ]);
      expect(Object.keys(summaries[0] ?? {}).sort()).toEqual(
        [
          "baseBranch",
          "baseCommit",
          "claimedAt",
          "attempt",
          "claimedBy",
          "completedAt",
          "createdAt",
          "createdFromBranch",
          "executionDeadlineAt",
          "id",
          "lastHeartbeatAt",
          "leaseExpiresAt",
          "previousTaskRunId",
          "projectId",
          "sessionRestored",
          "startedAt",
          "status",
          "taskId",
          "turn",
          "updatedAt",
          "workBranch",
          "workItemId",
        ].sort(),
      );
      expect(summaries[2]).toMatchObject({
        id: runs[2]?.id,
        taskId: task.id,
        projectId: target.projectId,
        turn: 1,
        attempt: 3,
        status: "queued",
      });
    },
  );

  concurrentTest(
    "keeps the newest runs past the limit, with their own numbers and predecessors",
    async () => {
      const target = await seedProjectAndTaskPrerequisites("summaries-limit");
      const { task, runs } = await createTaskWithRuns(target, 4);

      const summaries = await repo.listSummariesByTaskId(task.id, 2);

      const ids = runs.map((run) => run.id);
      expect(summaries.map((run) => run.id)).toEqual(ids.slice(2));
      expect(summaries.map((run) => run.attempt)).toEqual([3, 4]);
      expect(summaries.map((run) => run.previousTaskRunId)).toEqual(
        ids.slice(1, 3),
      );
    },
  );

  concurrentTest(
    "applies the liveness clocks to a running run whose lease lapsed",
    async () => {
      const target = await seedProjectAndTaskPrerequisites("summaries-lapsed");
      const { task, runs } = await createTaskWithRuns(target, 1);
      await getDb()
        .update(taskRuns)
        .set({
          status: "running",
          leaseExpiresAt: new Date(NOW.getTime() - 1_000),
        })
        .where(eq(taskRuns.id, runs[0]?.id ?? task.id));

      const [summary] = await repo.listSummariesByTaskId(task.id);

      expect(summary?.status).toBe("abandoned");
    },
  );

  concurrentTest("returns no runs for an unknown Task", async () => {
    expect(await repo.listSummariesByTaskId(createUuidV7())).toEqual([]);
  });
});
