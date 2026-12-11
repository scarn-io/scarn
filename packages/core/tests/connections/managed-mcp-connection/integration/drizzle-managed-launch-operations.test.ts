import { describe, expect } from "bun:test";
import { sql } from "drizzle-orm";
import { MANAGED_LAUNCH_MAX_OPEN_OPERATIONS } from "@/connections/managed-mcp-connection/domain/managed-launch-connection-entity";
import { getDb } from "@/lib/db";
import { waitFor } from "tests/support/wait-for";
import { concurrentTest } from "tests/utils";
import {
  DEADLINE,
  insertOperation,
  insertTaskRun,
  newLaunch,
  newOperation,
  NOW,
  operationCount,
  repo,
  seed,
} from "./drizzle-managed-launch-repo-test-support";

describe("DrizzleManagedLaunchRepo operations", () => {
  concurrentTest(
    "operations are capped per launch connection, and a deleted one frees a slot",
    async () => {
      const seeded = await seed();
      const { launch } = newLaunch(seeded);
      await repo.upsertOpen(launch, getDb());
      const operations = Array.from(
        { length: MANAGED_LAUNCH_MAX_OPEN_OPERATIONS },
        () => newOperation(launch.id),
      );
      const admitted = await Promise.all(
        operations.map((operation) => insertOperation(operation)),
      );
      expect(admitted.every(Boolean)).toBe(true);
      expect(await insertOperation(newOperation(launch.id))).toBe(false);
      expect(await operationCount(launch.id)).toBe(
        MANAGED_LAUNCH_MAX_OPEN_OPERATIONS,
      );

      const [first] = operations;
      if (!first) {
        throw new Error("Expected an operation");
      }
      await repo.deleteOperation(first.id);
      expect(await insertOperation(newOperation(launch.id))).toBe(true);
    },
  );

  concurrentTest("concurrent admissions never exceed the cap", async () => {
    const seeded = await seed();
    const { launch } = newLaunch(seeded);
    await repo.upsertOpen(launch, getDb());
    const admitted = await Promise.all(
      Array.from({ length: MANAGED_LAUNCH_MAX_OPEN_OPERATIONS + 4 }, () =>
        insertOperation(newOperation(launch.id)),
      ),
    );
    expect(admitted.filter(Boolean)).toHaveLength(
      MANAGED_LAUNCH_MAX_OPEN_OPERATIONS,
    );
    expect(await operationCount(launch.id)).toBe(
      MANAGED_LAUNCH_MAX_OPEN_OPERATIONS,
    );
  });

  concurrentTest(
    "an admission waiting on the launch lock counts the holder's committed operation",
    async () => {
      const seeded = await seed();
      const { launch } = newLaunch(seeded);
      await repo.upsertOpen(launch, getDb());
      await Promise.all(
        Array.from({ length: MANAGED_LAUNCH_MAX_OPEN_OPERATIONS - 1 }, () =>
          insertOperation(newOperation(launch.id)),
        ),
      );

      let release = () => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      const holderReady = Promise.withResolvers<number>();
      const holder = getDb().transaction(async (tx) => {
        const admitted = await repo.insertOperation(
          newOperation(launch.id),
          tx,
        );
        const backend = await tx.execute<{ pid: number }>(
          sql`SELECT pg_backend_pid() AS pid`,
        );
        holderReady.resolve(backend.rows[0]?.pid ?? -1);
        await held;
        return admitted;
      });
      const holderPid = await holderReady.promise;
      const waiter = getDb().transaction((tx) =>
        repo.insertOperation(newOperation(launch.id), tx),
      );
      await waitFor(async () => {
        const blocked = await getDb().execute<{ waiting: boolean }>(
          sql`SELECT EXISTS (
            SELECT 1 FROM pg_stat_activity
            WHERE ${holderPid}::int = ANY(pg_blocking_pids(pid))
          ) AS waiting`,
        );
        return blocked.rows[0]?.waiting === true;
      });
      release();

      expect(await holder).toBe(true);
      expect(await waiter).toBe(false);
      expect(await operationCount(launch.id)).toBe(
        MANAGED_LAUNCH_MAX_OPEN_OPERATIONS,
      );
    },
  );

  concurrentTest("a closed launch connection admits no operation", async () => {
    const seeded = await seed();
    const { launch } = newLaunch(seeded);
    await repo.upsertOpen(launch, getDb());
    await repo.closeAllForRun(seeded.taskRunId, NOW, getDb());

    expect(await insertOperation(newOperation(launch.id))).toBe(false);
    expect(await operationCount(launch.id)).toBe(0);
  });

  concurrentTest(
    "listOperations returns the run's operations across its launch connections",
    async () => {
      const seeded = await seed();
      const notion = newLaunch(seeded, "notion");
      const second = newLaunch(seeded, "notion-2");
      await repo.upsertOpen(notion.launch, getDb());
      await repo.upsertOpen(second.launch, getDb());
      const a = newOperation(notion.launch.id);
      const b = newOperation(second.launch.id);
      await insertOperation(a);
      await insertOperation(b);

      const listed = await repo.listOperations(seeded.taskRunId, getDb());
      expect(listed.map((operation) => operation.id).sort()).toEqual(
        [a.id, b.id].sort(),
      );
      expect(listed[0]).toMatchObject({
        connectionId: seeded.connection.id,
        startedAt: NOW,
        deadlineAt: DEADLINE,
      });
      expect(
        await repo.listOperations(
          await insertTaskRun(seeded.projectId),
          getDb(),
        ),
      ).toEqual([]);
    },
  );
});
