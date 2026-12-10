import { describe, expect, test, vi } from "bun:test";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import {
  TaskGroup,
  ConcurrencyGroupFullError,
  type TaskGroupDeps,
} from "@/tasks/task/application/task-group";
import type { ConcurrencyGroupKey } from "@/tasks/task/application/task-repo";
import type { TaskEntity } from "@/tasks/task/domain/task-entity";
import { buildTask, tx } from "./on-run-ended-fixtures";

const setup = (holding: TaskEntity[]) => {
  const task = buildTask("failed");
  const group: ConcurrencyGroupKey = {
    groupId: createUuidV7(),
    projectId: task.projectId,
    kind: "step",
    name: "fix",
    per: "workItem",
    scope: task.workItemId ?? "",
    max: 1,
    waiting: 10,
  };
  const lockConcurrencyGroups = vi.fn(() => Promise.resolve());
  const listMemberships = vi.fn((taskId: string) =>
    Promise.resolve(taskId === task.id ? [group] : []),
  );
  const deps = {
    taskRepo: {
      lockConcurrencyGroups,
      listMemberships,
      listLiveInConcurrencyGroup: vi.fn(() => Promise.resolve(holding)),
    },
  } as unknown as TaskGroupDeps;
  return {
    group: new TaskGroup(deps),
    task,
    key: group,
    lockConcurrencyGroups,
  };
};

describe("TaskGroup.reacquire", () => {
  test.concurrent("reacquires under the same advisory group lock", async () => {
    const { group, task, key, lockConcurrencyGroups } = setup([]);
    await group.reacquire(task, tx);
    expect(lockConcurrencyGroups).toHaveBeenCalledWith([key], tx);
  });

  test.concurrent(
    "does not defer even when the step has waiting room",
    async () => {
      const holder = buildTask("running");
      const { group, task } = setup([holder]);
      let failure: Error | undefined;
      try {
        await group.reacquire(task, tx);
      } catch (error) {
        if (!(error instanceof Error)) {
          throw error;
        }
        failure = error;
      }
      expect(failure).toBeInstanceOf(ConcurrencyGroupFullError);
      expect(failure).toMatchObject({
        heldBy: [holder.id],
        meta: { stepKey: "fix", heldBy: [holder.id] },
      });
    },
  );

  test.concurrent("slot-waiting Tasks do not hold a place", async () => {
    const { group, task } = setup([buildTask("waiting_for_concurrency_slot")]);
    await group.reacquire(task, tx);
  });

  test.concurrent(
    "a task with no group membership skips the group",
    async () => {
      const { group, lockConcurrencyGroups } = setup([]);
      await group.reacquire(buildTask("failed"), tx);
      expect(lockConcurrencyGroups).not.toHaveBeenCalled();
    },
  );
});
