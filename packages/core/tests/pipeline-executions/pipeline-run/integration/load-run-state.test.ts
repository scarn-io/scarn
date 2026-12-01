import { beforeAll, describe, expect } from "bun:test";
import { createApp } from "@scarn/api/app";
import {
  createUuidV7,
  parseUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import { createScarnTreaty } from "tests/treaty";
import { createAppContext } from "@/lib/di";
import { getDb } from "@/lib/db";
import { taskRuns } from "@/lib/db/schema";
import { loadRunState } from "@/pipeline-executions/pipeline-run/application/advance-pipeline-run";
import type { PipelineRunHistory } from "@/pipeline-executions/pipeline-run/application/pipeline-run-repo";
import type { PipelineRunEntity } from "@/pipeline-executions/pipeline-run/domain/pipeline-run-entity";
import { DrizzleTaskRunRepo } from "@/tasks/task-run/infra/drizzle-task-run-repo";
import { DrizzleTaskRunSnapshotReader } from "@/tasks/task-run/infra/drizzle-task-run-snapshot-reader";
import { concurrentTest, fixedTimeProvider, unwrapAsync } from "tests/utils";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";
import {
  seedTaskRunParent,
  seedWorkItem,
} from "tests/lib/db/seed-task-prerequisites";

const NOW = new Date("2026-08-01T12:00:00.000Z");

describe("loadRunState", () => {
  const apiClient = createScarnTreaty(
    createApp(createAppContext({ timeProvider: fixedTimeProvider(NOW) })),
  );
  const taskRunRepo = new DrizzleTaskRunRepo(fixedTimeProvider(NOW));
  const taskRunSnapshotReader = new DrizzleTaskRunSnapshotReader(
    fixedTimeProvider(NOW),
  );
  let projectId: UuidV7 | undefined;

  beforeAll(async () => {
    const owner = await createTestUserAndSession({
      email: `load-run-state-${crypto.randomUUID()}@example.com`,
    });
    const project = await unwrapAsync(
      apiClient.api.projects.post(
        {
          name: "Load Run State Project",
          description: "Project for loadRunState tests",
          gitUrl: "https://github.com/example/test-project.git",
        },
        { headers: { ...owner.authHeaders } },
      ),
    );
    projectId = parseUuidV7(project.id);
  });

  const requireProjectId = () => {
    if (!projectId) {
      throw new Error("Expected setup to complete");
    }
    return projectId;
  };

  const insertRun = async (input: {
    taskId: UuidV7;
    workItemId: UuidV7;
    number: number;
    status: "succeeded" | "failed" | "running";
    leaseExpiresAt?: Date;
    resultJson?: unknown;
    errorJson?: unknown;
    workBranch?: string;
  }): Promise<UuidV7> => {
    const id = createUuidV7();
    await getDb()
      .insert(taskRuns)
      .values({
        id,
        taskId: input.taskId,
        number: input.number,
        reason: input.number === 1 ? "initial" : "retry",
        projectId: requireProjectId(),
        workItemId: input.workItemId,
        status: input.status,
        leaseExpiresAt: input.leaseExpiresAt ?? null,
        resultJson: input.resultJson ?? null,
        errorJson: input.errorJson ?? null,
        workBranch: input.workBranch ?? null,
        startedAt: new Date("2026-08-01T10:00:00.000Z"),
        completedAt:
          input.status === "running"
            ? null
            : new Date("2026-08-01T10:30:00.000Z"),
      });
    return id;
  };

  concurrentTest(
    "reads each visit's Task as the full Task run read did",
    async () => {
      const workItemId = await seedWorkItem(requireProjectId());
      const { taskId } = await seedTaskRunParent({
        projectId: requireProjectId(),
        workItemId,
      });
      const task = { taskId, workItemId };
      const succeeded = await insertRun({
        ...task,
        number: 1,
        status: "succeeded",
        resultJson: { verdict: "fixed" },
        workBranch: "scarn/fix-cart",
      });
      const failed = await insertRun({
        ...task,
        number: 2,
        status: "failed",
        errorJson: { name: "boom", message: "it broke" },
      });
      const abandoned = await insertRun({
        ...task,
        number: 3,
        status: "running",
        leaseExpiresAt: new Date("2026-08-01T11:00:00.000Z"),
      });
      const ids = [succeeded, failed, abandoned];
      const history = {
        visits: [],
        laneGroups: [],
        lanes: [],
        visitTasks: ids.map((id, index) => ({
          visitId: createUuidV7(),
          attemptNumber: index + 1,
          taskId: id,
        })),
      } as unknown as PipelineRunHistory;
      const run = {
        id: createUuidV7(),
        workItemId,
        toRunInfo: () => ({}),
      } as unknown as PipelineRunEntity;

      const { state } = await loadRunState(
        run,
        {
          pipelineRunRepo: {
            loadHistory: () => Promise.resolve(history),
          } as never,
          workItemRepo: { load: () => Promise.resolve(null) } as never,
          nodeVisitQuestionRepo: {
            loadByRunId: () => Promise.resolve([]),
          } as never,
          taskRunSnapshotReader,
        },
        getDb(),
      );
      const fullRead = (await taskRunRepo.loadManyByIds(ids)).map((each) => ({
        id: each.id,
        status: each.status,
        result: each.resultJson,
        error: each.errorJson,
        workBranch: each.workBranch,
      }));

      const byId = <T extends { id: string }>(items: T[]) =>
        [...items].sort((a, b) => a.id.localeCompare(b.id));
      expect(byId(state.tasks)).toEqual(byId(fullRead));
      expect(byId(state.tasks)).toEqual(
        byId([
          {
            id: succeeded,
            status: "succeeded",
            result: { verdict: "fixed" },
            error: null,
            workBranch: "scarn/fix-cart",
          },
          {
            id: failed,
            status: "failed",
            result: null,
            error: { name: "boom", message: "it broke" },
            workBranch: null,
          },
          {
            id: abandoned,
            status: "abandoned",
            result: null,
            error: null,
            workBranch: null,
          },
        ]),
      );
    },
  );
});
