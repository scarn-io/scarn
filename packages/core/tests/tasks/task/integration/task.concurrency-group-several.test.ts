import { beforeAll, describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import type { UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { taskConcurrencyGroups } from "@/lib/db/schema";
import {
  ConcurrencyGroupEntity,
  type ConcurrencyGroupLimit,
} from "@/pipeline-definitions/concurrency-group/domain/concurrency-group-entity";
import type { Arrival } from "@/tasks/task/application/task-group";
import type { TaskMembership } from "@/tasks/task/application/task-repo";
import { TaskEntity } from "@/tasks/task/domain/task-entity";
import { type TaskStatus } from "@/tasks/task/contracts/task-status";
import { concurrentTest, unwrapAsync } from "tests/utils";
import { createConcurrencyGroupHarness } from "./concurrency-group-test-support";

/**
 * A Task in several concurrency groups (plan decision 8): admitted only when
 * every group has room, waiting (holding a place in none) when a full group
 * has waiting room, dropped when one has none. No product feature puts a
 * Task in two groups yet, so these build `named` groups and Tasks directly.
 */
describe("Task in several concurrency groups", () => {
  const h = createConcurrencyGroupHarness("concurrency-group-several");
  const { appContext } = h;
  let clock = Date.parse("2026-11-02T12:00:00.000Z");
  let workItemId: UuidV7 | undefined;
  beforeAll(async () => {
    workItemId = await h.seedItem();
  });

  /** A project-wide `named` group; `prefix` sets its place in lock order. */
  const group = async (prefix: string, limit: ConcurrencyGroupLimit) =>
    await appContext.concurrencyGroupRepo.findOrCreate(
      ConcurrencyGroupEntity.create({
        projectId: h.requireSetup().projectId,
        kind: "named",
        name: `${prefix}-${crypto.randomUUID()}`,
        per: "project",
        limit,
        now: new Date(clock),
      }),
      getDb(),
    );

  const memberships = (...groups: ConcurrencyGroupEntity[]): TaskMembership[] =>
    groups.map((each) => ({ group: each, scope: "" }));

  const createTask = async (
    status: TaskStatus,
    groups: readonly TaskMembership[],
    tx: Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0],
  ) => {
    clock += 1_000;
    const task = await appContext.taskRepo.create(
      TaskEntity.create({
        projectId: h.requireSetup().projectId,
        workItemId: workItemId ?? null,
        kind: "agent",
        prompt: "Do the work.",
        status,
        startedByUserId: null,
        createdAt: new Date(clock),
      }),
      tx,
    );
    await appContext.taskRepo.addMemberships(task, groups, tx);
    return task;
  };

  /** Arrives as `startTask` does: drop creates nothing, else creates the Task. */
  const arrive = async (
    groups: readonly TaskMembership[],
  ): Promise<{ arrival: Arrival; taskId: UuidV7 | null }> =>
    await getDb().transaction(async (tx) => {
      const arrival = await appContext.taskGroup.arrive(groups, tx);
      if (arrival.decision === "drop") {
        return { arrival, taskId: null };
      }
      const task = await createTask(
        arrival.decision === "wait" ? "waiting_for_concurrency_slot" : "queued",
        groups,
        tx,
      );
      return { arrival, taskId: task.id };
    });

  const statusOf = async (taskId: UuidV7) =>
    (await appContext.taskRepo.load(taskId))?.status;

  const end = async (taskId: UuidV7) => {
    await getDb().transaction(async (tx) => {
      const task = await appContext.taskRepo.load(taskId, tx);
      if (!task) {
        throw new Error(`Expected Task ${taskId}`);
      }
      const ended = await appContext.taskRepo.save(
        TaskEntity.rehydrate({ ...task.toJSON(), status: "succeeded" }),
        tx,
      );
      await appContext.taskGroup.ended(ended, tx);
    });
  };

  const holding = async (g: ConcurrencyGroupEntity) =>
    (
      await appContext.taskRepo.listLiveInConcurrencyGroup(
        {
          groupId: g.id,
          projectId: g.projectId,
          kind: g.kind,
          name: g.name,
          per: g.per,
          scope: "",
          max: g.limit?.max ?? null,
          waiting: g.limit?.waiting ?? null,
        },
        getDb(),
      )
    ).map((task) => `${task.id} ${task.status}`);

  concurrentTest(
    "a Task with one full group waits in both groups and holds a place in neither",
    async () => {
      const a = await group("a", { max: 1, waiting: 1 });
      const b = await group("b", { max: 1, waiting: 1 });
      const holder = await arrive(memberships(a));

      const waiter = await arrive(memberships(a, b));

      expect(waiter.arrival).toEqual({ decision: "wait" });
      expect(await holding(a)).toEqual([
        `${String(holder.taskId)} queued`,
        `${String(waiter.taskId)} waiting_for_concurrency_slot`,
      ]);
      expect(await holding(b)).toEqual([
        `${String(waiter.taskId)} waiting_for_concurrency_slot`,
      ]);
      const other = await arrive(memberships(b));
      expect(other.arrival).toEqual({ decision: "admit" });
    },
  );

  concurrentTest(
    "a Task with a full group and no room to wait is dropped, naming the first full group in lock order",
    async () => {
      const a = await group("a", { max: 1, waiting: 0 });
      const b = await group("b", { max: 1, waiting: 0 });
      const holder = await arrive(memberships(a, b));

      const dropped = await arrive(memberships(b, a));

      expect(dropped.taskId).toBeNull();
      expect(dropped.arrival).toMatchObject({
        decision: "drop",
        group: { groupId: a.id, name: a.name },
        heldBy: [holder.taskId],
      });
      const held = [`${String(holder.taskId)} queued`];
      expect(await holding(a)).toEqual(held);
      expect(await holding(b)).toEqual(held);
    },
  );

  concurrentTest(
    "a waiting Task is admitted only once every group it's in has room",
    async () => {
      const a = await group("a", { max: 1, waiting: 1 });
      const b = await group("b", { max: 1, waiting: 1 });
      const holderA = await arrive(memberships(a));
      const holderB = await arrive(memberships(b));
      const waiter = await arrive(memberships(a, b));
      if (!holderA.taskId || !holderB.taskId || !waiter.taskId) {
        throw new Error("Expected every Task to be created");
      }
      expect(await statusOf(waiter.taskId)).toBe(
        "waiting_for_concurrency_slot",
      );

      await end(holderA.taskId);
      expect(await statusOf(waiter.taskId)).toBe(
        "waiting_for_concurrency_slot",
      );

      await end(holderB.taskId);
      expect(await statusOf(waiter.taskId)).toBe("queued");
    },
  );

  concurrentTest(
    "an earlier waiter blocked on another group doesn't hold up a later Task that fits",
    async () => {
      const a = await group("a", { max: 1, waiting: 2 });
      const b = await group("b", { max: 1, waiting: 1 });
      const holderA = await arrive(memberships(a));
      await arrive(memberships(b));
      const blocked = await arrive(memberships(a, b));
      const later = await arrive(memberships(a));
      if (!holderA.taskId || !blocked.taskId || !later.taskId) {
        throw new Error("Expected every Task to be created");
      }

      await end(holderA.taskId);

      expect(await statusOf(blocked.taskId)).toBe(
        "waiting_for_concurrency_slot",
      );
      expect(await statusOf(later.taskId)).toBe("queued");
    },
  );

  concurrentTest(
    "arrivals locking the same groups in opposite orders don't deadlock",
    async () => {
      const a = await group("a", { max: 1, waiting: 20 });
      const b = await group("b", { max: 1, waiting: 20 });
      const arrivals = await Promise.all(
        Array.from(
          { length: 10 },
          async (_, index) =>
            await arrive(
              index % 2 === 0 ? memberships(a, b) : memberships(b, a),
            ),
        ),
      );

      expect(
        arrivals.filter((each) => each.arrival.decision === "admit"),
      ).toHaveLength(1);
      expect(
        arrivals.filter((each) => each.arrival.decision === "wait"),
      ).toHaveLength(9);
    },
    20_000,
  );

  concurrentTest(
    "a manual retry in two groups, one full, answers 409 and changes nothing",
    async () => {
      const a = await group("a", { max: 1, waiting: 5 });
      const b = await group("b", { max: 1, waiting: 5 });
      const cancelled = await getDb().transaction(
        async (tx) => await createTask("cancelled", memberships(a, b), tx),
      );
      const holder = await arrive(memberships(b));

      const retried = await h.apiClient.api
        .tasks({ taskId: cancelled.id })
        .retry.post(
          { expectedLatestRunId: null },
          { headers: h.requireSetup().headers },
        );

      expect(retried.error?.status).toBe(409);
      expect(retried.error?.value).toMatchObject({
        code: "Scarn.ConcurrencyGroupFull",
        meta: {
          group: { kind: "named", name: b.name, scope: null },
          heldBy: [holder.taskId],
        },
      });
      expect(await statusOf(cancelled.id)).toBe("cancelled");
      expect(
        await getDb()
          .select()
          .from(taskConcurrencyGroups)
          .where(eq(taskConcurrencyGroups.taskId, cancelled.id)),
      ).toHaveLength(2);
      expect(
        await unwrapAsync(
          h.apiClient.api
            .tasks({ taskId: cancelled.id })
            .runs.get({ headers: h.requireSetup().headers }),
        ),
      ).toEqual([]);
    },
  );

  concurrentTest(
    "a waiting Task's groups show which is full and who holds it",
    async () => {
      const a = await group("a", { max: 2, waiting: 1 });
      const b = await group("b", { max: 1, waiting: 1 });
      const holder = await arrive(memberships(b));
      const waiter = await arrive(memberships(a, b));
      if (!holder.taskId || !waiter.taskId) {
        throw new Error("Expected both Tasks");
      }
      const { projectId, headers } = h.requireSetup();

      const groups = await unwrapAsync(
        h.apiClient.api
          .projects({ projectId })
          .tasks({ taskId: waiter.taskId })
          ["concurrency-groups"].get({ headers }),
      );

      const byName = new Map(groups.map((each) => [each.name, each]));
      expect(byName.get(a.name)).toMatchObject({
        kind: "named",
        scope: null,
        max: 2,
        liveTasks: 0,
        waitingTasks: 1,
        full: false,
        heldBy: [],
      });
      expect(byName.get(b.name)).toMatchObject({
        kind: "named",
        scope: null,
        max: 1,
        waiting: 1,
        liveTasks: 1,
        waitingTasks: 1,
        full: true,
        heldBy: [{ id: holder.taskId, status: "queued" }],
      });
    },
  );
});
