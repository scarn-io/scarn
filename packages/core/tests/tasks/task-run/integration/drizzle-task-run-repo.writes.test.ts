/**
 * `DrizzleTaskRunRepo` writes and locks run as one statement each: `create`,
 * `save` and `saveMany` return their `RETURNING` row joined with the Task
 * instructions the written entity carries, and `lock` selects the run with
 * its Task `FOR UPDATE OF task_runs`. Each must equal what a fresh `load`
 * reads.
 */
import { describe, expect } from "bun:test";
import { concurrentTest } from "tests/utils";
import { getDb } from "@/lib/db";
import { projects } from "@/lib/db/schema";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { DrizzleTaskRunRepo } from "@/tasks/task-run/infra/drizzle-task-run-repo";
import { TaskEntity } from "@/tasks/task/domain/task-entity";
import { DrizzleTaskRepo } from "@/tasks/task/infra/drizzle-task-repo";
import { TaskRunEntity } from "@/tasks/task-run/domain/task-run-entity";
import {
  agentTaskInstructionColumns,
  seedTaskPrerequisites,
} from "tests/lib/db/seed-task-prerequisites";

const NOW = new Date("2026-06-15T12:00:00.000Z");

const repo = new DrizzleTaskRunRepo({
  now: () => NOW,
  nowIso: () => NOW.toISOString(),
});
const taskRepo = new DrizzleTaskRepo();

const firstRun = async (
  label: string,
  status: "queued" | "yielded" = "queued",
) => {
  const projectId = createUuidV7();
  await getDb()
    .insert(projects)
    .values({
      id: projectId,
      name: `task-run writes ${label}`,
      slug: `task-run-writes-${label}-${crypto.randomUUID()}`,
      gitUrl: "https://github.com/example/test-project.git",
      createdByUserId: createUuidV7(),
      orgId: createUuidV7(),
    });
  const { workItemId } = await seedTaskPrerequisites(projectId);
  const task = await taskRepo.create(
    TaskEntity.create({
      projectId,
      workItemId,
      ...agentTaskInstructionColumns,
      status: "queued",
      inputJson: {},
      createdAt: NOW,
    }),
  );
  return task.startRun({ status, now: NOW });
};

const continuationOf = (run: TaskRunEntity) =>
  TaskRunEntity.rehydrate({
    ...run.toJSON(),
    id: createUuidV7(),
    turn: run.turn + 1,
    attempt: 1,
    status: "queued",
  });

const loadJSON = async (id: UuidV7) => {
  const loaded = await repo.load(id);
  if (!loaded) {
    throw new Error(`task run ${id} not found`);
  }
  return loaded.toJSON();
};

describe("DrizzleTaskRunRepo single-statement writes and locks", () => {
  concurrentTest(
    "create returns the run a load reads, including its previous run",
    async () => {
      const first = await repo.create(await firstRun("create", "yielded"));
      const second = await repo.create(continuationOf(first));

      expect(second.previousTaskRunId).toBe(first.id);
      expect(first.toJSON()).toEqual(await loadJSON(first.id));
      expect(second.toJSON()).toEqual(await loadJSON(second.id));
    },
  );

  concurrentTest(
    "save returns the stored row where the upsert keeps stored values",
    async () => {
      const created = await repo.create(await firstRun("save"));

      const saved = await repo.save(
        TaskRunEntity.rehydrate({
          ...created.markRunning(NOW).toJSON(),
          createdAt: new Date(NOW.getTime() + 60_000),
        }),
      );

      expect(saved.createdAt?.toISOString()).toBe(NOW.toISOString());
      expect(saved.toJSON()).toEqual(await loadJSON(created.id));
    },
  );

  concurrentTest(
    "saveMany returns each run as a load reads it, in input order",
    async () => {
      const first = await repo.create(await firstRun("save-many", "yielded"));
      const second = await repo.create(continuationOf(first));

      const saved = await repo.saveMany([
        second.markRunning(NOW),
        TaskRunEntity.rehydrate({ ...first.toJSON(), workBranch: "scarn/a" }),
      ]);

      expect(saved.map((run) => run.toJSON())).toEqual([
        await loadJSON(second.id),
        await loadJSON(first.id),
      ]);
    },
  );

  concurrentTest("lock returns the run a load reads", async () => {
    const created = await repo.create(await firstRun("lock"));

    const locked = await getDb().transaction(
      async (tx) => await repo.lock(created.id, tx),
    );
    const missing = await getDb().transaction(
      async (tx) => await repo.lock(createUuidV7(), tx),
    );

    expect(locked?.toJSON()).toEqual(await loadJSON(created.id));
    expect(missing).toBeNull();
  });
});
