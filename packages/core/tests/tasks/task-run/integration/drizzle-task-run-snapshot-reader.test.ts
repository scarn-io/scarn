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
import { DrizzleTaskRunSnapshotReader } from "@/tasks/task-run/infra/drizzle-task-run-snapshot-reader";
import { concurrentTest, fixedTimeProvider, unwrapAsync } from "tests/utils";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";
import {
  seedTaskRunParent,
  seedWorkItem,
} from "tests/lib/db/seed-task-prerequisites";

const NOW = new Date("2026-08-01T12:00:00.000Z");

describe("DrizzleTaskRunSnapshotReader", () => {
  const apiClient = createScarnTreaty(
    createApp(createAppContext({ timeProvider: fixedTimeProvider(NOW) })),
  );
  const reader = new DrizzleTaskRunSnapshotReader(fixedTimeProvider(NOW));
  let projectId: UuidV7 | undefined;

  beforeAll(async () => {
    const owner = await createTestUserAndSession({
      email: `task-snapshot-${crypto.randomUUID()}@example.com`,
    });
    const project = await unwrapAsync(
      apiClient.api.projects.post(
        {
          name: "Task Snapshot Project",
          description: "Project for task run snapshot tests",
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
    status: "succeeded" | "running";
    leaseExpiresAt?: Date;
    resultJson?: unknown;
    workBranch?: string;
    sessionRestored?: boolean;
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
        workBranch: input.workBranch ?? null,
        sessionRestored: input.sessionRestored ?? null,
        startedAt: new Date("2026-08-01T10:00:00.000Z"),
        completedAt:
          input.status === "succeeded"
            ? new Date("2026-08-01T10:30:00.000Z")
            : null,
      });
    return id;
  };

  const seedTask = async () => {
    const workItemId = await seedWorkItem(requireProjectId());
    const { taskId } = await seedTaskRunParent({
      projectId: requireProjectId(),
      workItemId,
    });
    return { taskId, workItemId };
  };

  concurrentTest(
    "reads the scalar columns, with the liveness overlay on an expired lease",
    async () => {
      const task = await seedTask();
      const done = await insertRun({
        ...task,
        number: 1,
        status: "succeeded",
        workBranch: "scarn/fix-cart",
        sessionRestored: true,
      });
      const expired = await insertRun({
        ...task,
        number: 2,
        status: "running",
        leaseExpiresAt: new Date("2026-08-01T11:00:00.000Z"),
      });
      const live = await insertRun({
        ...task,
        number: 3,
        status: "running",
        leaseExpiresAt: new Date("2026-08-01T13:00:00.000Z"),
      });

      const snapshots = await reader.loadMany([done, expired, live], []);
      const byId = new Map(snapshots.map((item) => [item.id, item]));

      expect(byId.get(done)).toEqual({
        id: done,
        status: "succeeded",
        startedAt: new Date("2026-08-01T10:00:00.000Z"),
        completedAt: new Date("2026-08-01T10:30:00.000Z"),
        workBranch: "scarn/fix-cart",
        sessionRestored: true,
        resultJson: null,
      });
      expect(byId.get(expired)?.status).toBe("abandoned");
      expect(byId.get(live)?.status).toBe("running");
    },
  );

  concurrentTest(
    "returns result_json only for the result ids and omits unknown ids",
    async () => {
      const task = await seedTask();
      const asked = await insertRun({
        ...task,
        number: 1,
        status: "succeeded",
        resultJson: { verdict: "fixed" },
      });
      const notAsked = await insertRun({
        ...task,
        number: 2,
        status: "succeeded",
        resultJson: { verdict: "also fixed" },
      });
      const unknown = createUuidV7();

      const snapshots = await reader.loadMany(
        [asked, notAsked, unknown],
        [asked, unknown],
      );
      const byId = new Map(snapshots.map((item) => [item.id, item]));

      expect(snapshots).toHaveLength(2);
      expect(byId.get(asked)?.resultJson).toEqual({ verdict: "fixed" });
      expect(byId.get(notAsked)?.resultJson).toBeNull();
      expect(byId.has(unknown)).toBe(false);
    },
  );

  concurrentTest("returns nothing for no ids", async () => {
    expect(await reader.loadMany([], [])).toEqual([]);
  });
});
