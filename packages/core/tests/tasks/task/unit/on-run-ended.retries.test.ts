import { describe, expect, test } from "bun:test";
import { nthRun, type NthRunStep } from "tests/tasks/task/task-run-sequence";
import { onRunEnded } from "@/tasks/task/application/on-run-ended";
import type { TaskEntity } from "@/tasks/task/domain/task-entity";
import type { TaskRunEntity } from "@/tasks/task-run/domain/task-run-entity";
import { buildTask, LATER, NOW, setup, tx } from "./on-run-ended-fixtures";

describe("onRunEnded: retries", () => {
  const RETRY = [{ on: ["MergeConflict"], maxAttempts: 2 }];

  const queuedRun = (
    task: TaskEntity,
    number: number,
    step: NthRunStep = "retry",
    baseBranch: string | null = null,
  ) =>
    nthRun(task, number, step, {
      status: "queued",
      baseBranch,
      now: NOW,
    }).markRunning(NOW);

  const fail = (run: TaskRunEntity, name = "MergeConflict") =>
    run.complete("failed", LATER, {
      resultJson: null,
      errorJson: { name, message: "boom" },
    });

  test.concurrent(
    "a failure the policy retries queues a retry run from its turn's base branch and keeps the engine out",
    async () => {
      const task = buildTask("running", null, RETRY);
      const run = fail(queuedRun(task, 1, "retry", "main"));
      const { deps, created, taskChanged, enqueued } = setup(task, [run]);

      const ended = await onRunEnded(run, deps, tx);

      expect(enqueued).toEqual([task.projectId]);
      expect(created).toHaveLength(1);
      expect(created[0]).toMatchObject({
        taskId: task.id,
        turn: 1,
        attempt: 2,
        status: "queued",
        baseBranch: "main",
        inputJson: task.inputJson,
      });
      expect(ended.status).toBe("queued");
      expect(taskChanged).not.toHaveBeenCalled();
    },
  );

  test.concurrent(
    "a failure past maxAttempts fails the Task and tells the port",
    async () => {
      const task = buildTask("running", null, RETRY);
      const first = fail(queuedRun(task, 1));
      const run = fail(queuedRun(task, 2));
      const { deps, created, taskChanged, enqueued } = setup(task, [
        first,
        run,
      ]);

      const ended = await onRunEnded(run, deps, tx);

      expect(created).toEqual([]);
      expect(enqueued).toEqual([]);
      expect(ended).toMatchObject({
        status: "failed",
        errorJson: { name: "MergeConflict", message: "boom" },
      });
      expect(taskChanged).toHaveBeenCalledWith(ended, run, tx);
    },
  );

  test.concurrent(
    "maxAttempts 1 never retries: the first failure fails the Task",
    async () => {
      const task = buildTask("running", null, [
        { on: ["MergeConflict"], maxAttempts: 1 },
      ]);
      const run = fail(queuedRun(task, 1));
      const { deps, created, taskChanged } = setup(task, [run]);

      const ended = await onRunEnded(run, deps, tx);

      expect(created).toEqual([]);
      expect(ended.status).toBe("failed");
      expect(taskChanged).toHaveBeenCalled();
    },
  );

  test.concurrent(
    "an error the policy doesn't name fails the Task",
    async () => {
      const task = buildTask("running", null, RETRY);
      const run = fail(queuedRun(task, 1), "Scarn.StepFailed");
      const { deps, created, taskChanged } = setup(task, [run]);

      const ended = await onRunEnded(run, deps, tx);

      expect(created).toEqual([]);
      expect(ended.status).toBe("failed");
      expect(taskChanged).toHaveBeenCalled();
    },
  );

  test.concurrent("a timeout is retried as Scarn.Timeout", async () => {
    const task = buildTask("running", null, [
      { on: ["Scarn.Timeout"], maxAttempts: 2 },
    ]);
    const run = queuedRun(task, 1).failWith(
      "timeout",
      { code: "TASK_TIMED_OUT" },
      LATER,
    );
    const { deps, created } = setup(task, [run]);

    const ended = await onRunEnded(run, deps, tx);

    expect(created).toHaveLength(1);
    expect(ended.status).toBe("queued");
  });

  test.concurrent(
    "earlier yields don't use up retries: yield, fail retries; yield, fail, retry, fail stops",
    async () => {
      const task = buildTask("running", 3, RETRY);
      const yielded = queuedRun(task, 1).yield(LATER, {
        message: "v1 or v2?",
      });
      const continued = fail(queuedRun(task, 2, "nextTurn"));
      const once = setup(task, [yielded, continued]);

      expect((await onRunEnded(continued, once.deps, tx)).status).toBe(
        "queued",
      );
      expect(once.created[0]).toMatchObject({ turn: 2, attempt: 2 });

      const retried = fail(
        task.retry(continued, { status: "queued", now: NOW }).markRunning(NOW),
      );
      const twice = setup(task, [yielded, continued, retried]);

      expect((await onRunEnded(retried, twice.deps, tx)).status).toBe("failed");
      expect(twice.created).toEqual([]);
      expect(twice.taskChanged).toHaveBeenCalled();
    },
  );

  test.concurrent(
    "retries used up in turn 1 leave turn 2 its own, from turn 2's base branch",
    async () => {
      const task = buildTask("running", 3, RETRY);
      const turn1 = fail(queuedRun(task, 1, "retry", "main"));
      const retry1 = task
        .retry(turn1, { status: "running", baseBranch: "main", now: NOW })
        .yield(LATER, { message: "v1 or v2?" });
      const turn2 = fail(
        task
          .nextTurn(retry1, {
            status: "queued",
            baseBranch: "turn-1-work",
            baseCommit: "abc",
            now: NOW,
          })
          .markRunning(NOW),
      );
      const { deps, created } = setup(task, [turn1, retry1, turn2]);

      expect((await onRunEnded(turn2, deps, tx)).status).toBe("queued");
      expect(created[0]).toMatchObject({
        turn: 2,
        attempt: 2,
        baseBranch: "turn-1-work",
        baseCommit: "abc",
      });
    },
  );

  test.concurrent(
    "a yield past maxTurns is never retried, even under Scarn.All",
    async () => {
      const task = buildTask("running", 0, [
        { on: ["Scarn.All"], maxAttempts: 5 },
      ]);
      const run = queuedRun(task, 1).yield(LATER, {
        message: "v1 or v2?",
      });
      const { deps, created } = setup(task, [run]);

      const ended = await onRunEnded(run, deps, tx);

      expect(created).toEqual([]);
      expect(ended.errorJson).toMatchObject({
        name: "Scarn.MaxTurnsExceeded",
      });
    },
  );

  test.concurrent(
    "a failed run that isn't the Task's latest queues nothing",
    async () => {
      const task = buildTask("running", null, RETRY);
      const run = fail(queuedRun(task, 1));
      const later = queuedRun(task, 2);
      const { deps, created, saved, taskChanged } = setup(task, [run, later]);

      await onRunEnded(run, deps, tx);

      expect(created).toEqual([]);
      expect(saved).toEqual([]);
      expect(deps.taskGroup.ended).not.toHaveBeenCalled();
      expect(taskChanged).not.toHaveBeenCalled();
    },
  );
});
