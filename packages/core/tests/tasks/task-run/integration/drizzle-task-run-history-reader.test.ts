import { beforeAll, describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import { createApp } from "@scarn/api/app";
import {
  createUuidV7,
  parseUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import { createScarnTreaty } from "tests/treaty";
import { createAppContext } from "@/lib/di";
import { getDb } from "@/lib/db";
import { taskRuns, tasks } from "@/lib/db/schema";
import { DrizzleTaskRunHistoryReader } from "@/tasks/task-run/infra/drizzle-task-run-history-reader";
import { concurrentTest, fixedTimeProvider, unwrapAsync } from "tests/utils";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";
import {
  seedTaskRunParent,
  seedWorkItem,
} from "tests/lib/db/seed-task-prerequisites";

const NOW = new Date("2026-08-01T12:00:00.000Z");

describe("DrizzleTaskRunHistoryReader", () => {
  const apiClient = createScarnTreaty(
    createApp(createAppContext({ timeProvider: fixedTimeProvider(NOW) })),
  );
  const reader = new DrizzleTaskRunHistoryReader();
  let projectId: UuidV7 | undefined;
  let ownerId: UuidV7 | undefined;

  beforeAll(async () => {
    const owner = await createTestUserAndSession({
      email: `task-history-${crypto.randomUUID()}@example.com`,
    });
    ownerId = parseUuidV7(owner.userId);
    const project = await unwrapAsync(
      apiClient.api.projects.post(
        {
          name: "Task History Project",
          description: "Project for task history tests",
          gitUrl: "https://github.com/example/test-project.git",
        },
        { headers: { ...owner.authHeaders } },
      ),
    );
    projectId = parseUuidV7(project.id);
  });

  const requireSetup = () => {
    if (!projectId || !ownerId) {
      throw new Error("Expected setup to complete");
    }
    return { projectId, ownerId };
  };

  const insertRun = async (input: {
    taskId: UuidV7;
    workItemId: UuidV7;
    number: number;
    status: "succeeded" | "failed" | "running";
    createdAt: Date;
    leaseExpiresAt?: Date;
  }): Promise<UuidV7> => {
    const id = createUuidV7();
    await getDb()
      .insert(taskRuns)
      .values({
        id,
        taskId: input.taskId,
        turn: 1,
        attempt: input.number,
        projectId: requireSetup().projectId,
        workItemId: input.workItemId,
        status: input.status,
        leaseExpiresAt: input.leaseExpiresAt ?? null,
        createdAt: input.createdAt,
        updatedAt: input.createdAt,
      });
    return id;
  };

  const seedTask = async (workItemId: UuidV7) =>
    (
      await seedTaskRunParent({
        projectId: requireSetup().projectId,
        workItemId,
      })
    ).taskId;

  const linkToPreviousTask = async (taskId: UuidV7, previousTaskId: UuidV7) =>
    await getDb()
      .update(tasks)
      .set({ previousTaskId })
      .where(eq(tasks.id, taskId));

  concurrentTest(
    "returns the chain oldest first, across the Tasks it follows",
    async () => {
      const workItemId = await seedWorkItem(requireSetup().projectId);
      const firstTask = await seedTask(workItemId);
      const secondTask = await seedTask(workItemId);
      const siblingTask = await seedTask(workItemId);
      await linkToPreviousTask(secondTask, firstTask);
      const first = await insertRun({
        taskId: firstTask,
        workItemId,
        number: 1,
        status: "succeeded",
        createdAt: new Date("2026-08-01T10:00:00.000Z"),
      });
      const retry = await insertRun({
        taskId: firstTask,
        workItemId,
        number: 2,
        status: "failed",
        createdAt: new Date("2026-08-01T10:10:00.000Z"),
      });
      const latest = await insertRun({
        taskId: secondTask,
        workItemId,
        number: 1,
        status: "running",
        createdAt: new Date("2026-08-01T10:20:00.000Z"),
        leaseExpiresAt: new Date("2026-08-01T11:00:00.000Z"),
      });
      await insertRun({
        taskId: siblingTask,
        workItemId,
        number: 1,
        status: "succeeded",
        createdAt: new Date("2026-08-01T10:30:00.000Z"),
      });
      const history = await reader.loadHistory(latest, NOW);

      expect(
        history.map(({ taskRunId, previousTaskRunId, status, createdAt }) => ({
          taskRunId,
          previousTaskRunId,
          status,
          createdAt: createdAt.toISOString(),
        })),
      ).toEqual([
        {
          taskRunId: first,
          previousTaskRunId: null,
          status: "succeeded",
          createdAt: "2026-08-01T10:00:00.000Z",
        },
        {
          taskRunId: retry,
          previousTaskRunId: first,
          status: "failed",
          createdAt: "2026-08-01T10:10:00.000Z",
        },
        {
          taskRunId: latest,
          previousTaskRunId: retry,
          status: "abandoned",
          createdAt: "2026-08-01T10:20:00.000Z",
        },
      ]);
    },
  );

  concurrentTest("returns nothing for an unknown run", async () => {
    expect(await reader.loadHistory(createUuidV7(), NOW)).toEqual([]);
  });
});
