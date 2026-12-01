import { describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import { concurrentTest } from "tests/utils";
import { getDb } from "@/lib/db";
import { projects, taskRuns } from "@/lib/db/schema";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { DrizzleTaskRunRepo } from "@/tasks/task-run/infra/drizzle-task-run-repo";
import { TaskEntity } from "@/tasks/task/domain/task-entity";
import { DrizzleTaskRepo } from "@/tasks/task/infra/drizzle-task-repo";
import {
  agentTaskInstructionColumns,
  seedTaskPrerequisites,
  seedWorkItem,
} from "tests/lib/db/seed-task-prerequisites";

const NOW = new Date("2026-06-15T12:00:00.000Z");
const PAST = new Date(NOW.getTime() - 1_000);
const FUTURE = new Date(NOW.getTime() + 60_000);

type Target = { projectId: UuidV7; workItemId: UuidV7 };

const seedProject = async (label: string): Promise<Target> => {
  const db = getDb();
  const projectId = createUuidV7();
  await db.insert(projects).values({
    id: projectId,
    name: `expired-running test project ${label}`,
    slug: `expired-running-${label}-${crypto.randomUUID()}`,
    gitUrl: "https://github.com/example/test-project.git",
    createdByUserId: createUuidV7(),
    orgId: createUuidV7(),
  });
  const { workItemId } = await seedTaskPrerequisites(projectId, db);
  return { projectId, workItemId };
};

/**
 * `listExpiredRunningIds` against real Postgres: the `running` runs whose
 * deadline or lease has passed, with the status `effectiveTaskRunStatus`
 * gives them (`timeout` wins when both have passed, and a clock equal to
 * `now` counts as passed).
 */
describe("DrizzleTaskRunRepo listExpiredRunningIds", () => {
  const repo = new DrizzleTaskRunRepo({
    now: () => NOW,
    nowIso: () => NOW.toISOString(),
  });
  const taskRepo = new DrizzleTaskRepo();

  const seedRun = async (
    target: Target,
    clocks: {
      status: "queued" | "running";
      leaseExpiresAt?: Date;
      executionDeadlineAt?: Date;
      workItemId?: UuidV7;
    },
  ) => {
    const task = await taskRepo.create(
      TaskEntity.create({
        projectId: target.projectId,
        workItemId: clocks.workItemId ?? target.workItemId,
        ...agentTaskInstructionColumns,
        status: "queued",
        inputJson: {},
        createdAt: NOW,
      }),
    );
    const run = await repo.create(
      task.newRun({ number: 1, reason: "initial", status: "queued", now: NOW }),
    );
    await getDb()
      .update(taskRuns)
      .set({
        status: clocks.status,
        leaseExpiresAt: clocks.leaseExpiresAt ?? null,
        executionDeadlineAt: clocks.executionDeadlineAt ?? null,
      })
      .where(eq(taskRuns.id, run.id));
    return run.id;
  };

  concurrentTest(
    "lists running runs past their lease or deadline with their effective status, oldest first",
    async () => {
      const target = await seedProject("statuses");
      const abandoned = await seedRun(target, {
        status: "running",
        leaseExpiresAt: PAST,
        executionDeadlineAt: FUTURE,
      });
      const timedOut = await seedRun(target, {
        status: "running",
        leaseExpiresAt: FUTURE,
        executionDeadlineAt: NOW,
      });
      const both = await seedRun(target, {
        status: "running",
        leaseExpiresAt: PAST,
        executionDeadlineAt: PAST,
      });
      const leaseOnly = await seedRun(target, {
        status: "running",
        leaseExpiresAt: NOW,
      });
      await seedRun(target, {
        status: "running",
        leaseExpiresAt: FUTURE,
        executionDeadlineAt: FUTURE,
      });
      await seedRun(target, { status: "queued" });
      const other = await seedProject("other");
      await seedRun(other, { status: "running", leaseExpiresAt: PAST });

      const expired = await repo.listExpiredRunningIds(
        target.projectId,
        10,
        NOW,
      );

      expect(expired).toEqual([
        { id: abandoned, status: "abandoned" },
        { id: timedOut, status: "timeout" },
        { id: both, status: "timeout" },
        { id: leaseOnly, status: "abandoned" },
      ]);
    },
  );

  concurrentTest("keeps only the given work item's runs", async () => {
    const target = await seedProject("work-item");
    const otherWorkItemId = await seedWorkItem(target.projectId);
    const matching = await seedRun(target, {
      status: "running",
      leaseExpiresAt: PAST,
    });
    await seedRun(target, {
      status: "running",
      leaseExpiresAt: PAST,
      workItemId: otherWorkItemId,
    });

    const expired = await repo.listExpiredRunningIds(
      target.projectId,
      10,
      NOW,
      undefined,
      target.workItemId,
    );

    expect(expired).toEqual([{ id: matching, status: "abandoned" }]);
  });

  concurrentTest("returns at most limit runs", async () => {
    const target = await seedProject("limit");
    const first = await seedRun(target, {
      status: "running",
      leaseExpiresAt: PAST,
    });
    await seedRun(target, { status: "running", leaseExpiresAt: PAST });

    const expired = await repo.listExpiredRunningIds(target.projectId, 1, NOW);

    expect(expired).toEqual([{ id: first, status: "abandoned" }]);
  });
});
