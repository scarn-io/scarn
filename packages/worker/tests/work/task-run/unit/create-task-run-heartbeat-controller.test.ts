import { describe, expect, test, vi } from "bun:test";
import { parseUuidV7 } from "../../../../src/common/contracts/uuid-v7";
import {
  createTaskRunHeartbeatController,
  type HeartbeatTimers,
} from "../../../../src/work/task-run/application/create-task-run-heartbeat-controller";
import { isTaskRunCancelledResponse } from "../../../../src/work/task-run/application/task-run-cancelled-error";
import type { ManagedAuthorityAbortReason } from "../../../../src/work/task-run/application/managed-authority-lost-error";
import type { TaskRunWorkerClient } from "../../../../src/work/task-run/contracts/process-project-work-types";

const TASK_RUN_ID = parseUuidV7("01966a2c-9494-7db5-aa46-0f8f5cbbe003");

function problem(status: number): Error {
  return new Error(
    JSON.stringify({ type: "about:blank", title: "x", status, code: "X" }),
  );
}

type FakeTimer = { at: number; callback: () => void; cancelled: boolean };

/**
 * A manual clock for the heartbeat loop: time only moves when a test fires
 * the next due timer, so a 1s poll interval costs nothing.
 */
function createFakeTimers() {
  let now = 0;
  const pending: FakeTimer[] = [];

  const timers: HeartbeatTimers = {
    now: () => now,
    schedule(callback, delayMs) {
      const timer = { at: now + delayMs, callback, cancelled: false };
      pending.push(timer);
      return () => {
        timer.cancelled = true;
      };
    },
  };

  function settle(): Promise<void> {
    return new Promise((resolve) => setImmediate(resolve));
  }

  function takeNextDue(until: number): FakeTimer | undefined {
    let next: FakeTimer | undefined;
    for (const timer of pending) {
      if (timer.cancelled || timer.at > until) continue;
      if (next === undefined || timer.at < next.at) next = timer;
    }
    if (next !== undefined) pending.splice(pending.indexOf(next), 1);
    return next;
  }

  async function fire(timer: FakeTimer): Promise<void> {
    now = Math.max(now, timer.at);
    timer.callback();
    await settle();
  }

  return {
    timers,
    async advanceUntil(condition: () => boolean, maxTimers = 50) {
      await settle();
      for (let i = 0; i < maxTimers && !condition(); i += 1) {
        const timer = takeNextDue(Number.POSITIVE_INFINITY);
        if (timer === undefined) return;
        await fire(timer);
      }
    },
    async advanceBy(ms: number) {
      const until = now + ms;
      await settle();
      for (let timer = takeNextDue(until); timer; timer = takeNextDue(until)) {
        await fire(timer);
      }
      now = until;
    },
  };
}

function startController(
  heartbeatTaskRun: TaskRunWorkerClient["heartbeatTaskRun"],
  options: {
    leaseDurationSeconds?: number;
    abortManagedAuthorityLost?: (reason: ManagedAuthorityAbortReason) => void;
    abortCancelled?: () => void;
  } = {},
) {
  const client = { heartbeatTaskRun } as unknown as TaskRunWorkerClient;
  const clock = createFakeTimers();
  const controller = createTaskRunHeartbeatController(
    client,
    {
      sleep: () => Promise.resolve(),
      logger: { debug: vi.fn(), log: vi.fn(), error: vi.fn() },
      timers: clock.timers,
    },
    {
      taskRunId: TASK_RUN_ID,
      claimToken: "claim",
      leaseDurationSeconds: options.leaseDurationSeconds ?? 0,
      run: {
        abortManagedAuthorityLost: options.abortManagedAuthorityLost ?? vi.fn(),
        abortCancelled: options.abortCancelled ?? vi.fn(),
      },
    },
  );
  return { controller, clock };
}

describe("createTaskRunHeartbeatController", () => {
  test.each([404, 409])(
    "a %d heartbeat marks the run cancelled and stops the loop",
    async (status) => {
      const heartbeatTaskRun = vi.fn(() => Promise.reject(problem(status)));
      const { controller, clock } = startController(heartbeatTaskRun);

      await clock.advanceUntil(() => controller.isCancelled());

      expect(controller.isCancelled()).toBe(true);
      await controller.stop();
      expect(heartbeatTaskRun).toHaveBeenCalledTimes(1);
    },
  );

  test("a 200 with a non-running status marks the run cancelled and stops the loop", async () => {
    const heartbeatTaskRun = vi.fn(() =>
      Promise.resolve({
        status: "timeout" as const,
        managedAuthority: "ok" as const,
      }),
    );
    const { controller, clock } = startController(heartbeatTaskRun);

    await clock.advanceUntil(() => controller.isCancelled());

    expect(controller.isCancelled()).toBe(true);
    expect(controller.lastKnownStatus()).toBe("timeout");
    await controller.stop();
    expect(heartbeatTaskRun).toHaveBeenCalledTimes(1);
  });

  test.each([404, 409])(
    "a %d heartbeat aborts the run as cancelled, so a call in flight stops",
    async (status) => {
      const abortCancelled = vi.fn();
      const { controller, clock } = startController(
        vi.fn(() => Promise.reject(problem(status))),
        { abortCancelled },
      );

      await clock.advanceUntil(() => controller.isCancelled());
      await controller.stop();

      expect(abortCancelled).toHaveBeenCalledTimes(1);
    },
  );

  test.each(["cancelled", "timeout", "failed"] as const)(
    "a 200 with status %s aborts the run as cancelled",
    async (status) => {
      const abortCancelled = vi.fn();
      const { controller, clock } = startController(
        vi.fn(() =>
          Promise.resolve({ status, managedAuthority: "ok" as const }),
        ),
        { abortCancelled },
      );

      await clock.advanceUntil(() => controller.isCancelled());
      await controller.stop();

      expect(abortCancelled).toHaveBeenCalledTimes(1);
    },
  );

  test.each(["succeeded", "yielded"] as const)(
    "a 200 with status %s, which the worker reported itself, aborts nothing",
    async (status) => {
      const abortCancelled = vi.fn();
      const { controller, clock } = startController(
        vi.fn(() =>
          Promise.resolve({ status, managedAuthority: "ok" as const }),
        ),
        { abortCancelled },
      );

      await clock.advanceUntil(() => controller.isCancelled());
      await controller.stop();

      expect(abortCancelled).not.toHaveBeenCalled();
    },
  );

  test("a 200 with status running keeps the loop going", async () => {
    const heartbeatTaskRun = vi.fn(() =>
      Promise.resolve({
        status: "running" as const,
        managedAuthority: "ok" as const,
      }),
    );
    const { controller, clock } = startController(heartbeatTaskRun);

    await clock.advanceUntil(() => heartbeatTaskRun.mock.calls.length >= 2);
    await controller.stop();

    expect(heartbeatTaskRun.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(controller.isCancelled()).toBe(false);
    expect(controller.lastKnownStatus()).toBe("running");
  });

  test("a transient failure is not a cancellation", async () => {
    const heartbeatTaskRun = vi.fn(() =>
      Promise.reject(new Error("socket hang up")),
    );
    const { controller, clock } = startController(heartbeatTaskRun);

    await clock.advanceUntil(() => heartbeatTaskRun.mock.calls.length >= 1);
    await controller.stop();

    expect(heartbeatTaskRun).toHaveBeenCalled();
    expect(controller.isCancelled()).toBe(false);
  });

  test("a heartbeat reporting lost managed authority aborts the run with its reason and keeps the lease alive", async () => {
    const heartbeatTaskRun = vi.fn(() =>
      Promise.resolve({
        status: "running" as const,
        managedAuthority: { lost: "disconnected" as const },
      }),
    );
    const abortManagedAuthorityLost = vi.fn();
    const { controller, clock } = startController(heartbeatTaskRun, {
      abortManagedAuthorityLost,
    });

    await clock.advanceUntil(() => heartbeatTaskRun.mock.calls.length >= 2);
    await controller.stop();

    expect(abortManagedAuthorityLost).toHaveBeenCalledWith("disconnected");
    expect(controller.isCancelled()).toBe(false);
  });

  test("an armed watchdog aborts with control_lost once heartbeats have failed for a whole lease", async () => {
    const heartbeatTaskRun = vi.fn(() =>
      Promise.reject(new Error("socket hang up")),
    );
    const abortManagedAuthorityLost = vi.fn();
    const { controller, clock } = startController(heartbeatTaskRun, {
      leaseDurationSeconds: 1,
      abortManagedAuthorityLost,
    });
    controller.armManagedWatchdog();

    await clock.advanceUntil(
      () => abortManagedAuthorityLost.mock.calls.length > 0,
    );
    await controller.stop();

    expect(abortManagedAuthorityLost).toHaveBeenCalledTimes(1);
    expect(abortManagedAuthorityLost).toHaveBeenCalledWith("control_lost");
  });

  test("without an armed watchdog, failing heartbeats never abort the run", async () => {
    const heartbeatTaskRun = vi.fn(() =>
      Promise.reject(new Error("socket hang up")),
    );
    const abortManagedAuthorityLost = vi.fn();
    const { controller, clock } = startController(heartbeatTaskRun, {
      leaseDurationSeconds: 1,
      abortManagedAuthorityLost,
    });

    await clock.advanceUntil(() => heartbeatTaskRun.mock.calls.length >= 2);
    await controller.stop();

    expect(abortManagedAuthorityLost).not.toHaveBeenCalled();
  });

  test("stopping the loop disarms the watchdog", async () => {
    const abortManagedAuthorityLost = vi.fn();
    const { controller, clock } = startController(
      vi.fn(() => Promise.reject(new Error("socket hang up"))),
      { leaseDurationSeconds: 1, abortManagedAuthorityLost },
    );
    controller.armManagedWatchdog();

    await controller.stop();
    await clock.advanceBy(1_100);

    expect(abortManagedAuthorityLost).not.toHaveBeenCalled();
  });
});

describe("isTaskRunCancelledResponse", () => {
  test("recognises 404 and 409 problem details only", () => {
    expect(isTaskRunCancelledResponse(problem(404))).toBe(true);
    expect(isTaskRunCancelledResponse(problem(409))).toBe(true);
    expect(isTaskRunCancelledResponse(problem(500))).toBe(false);
    expect(isTaskRunCancelledResponse(new Error("404"))).toBe(false);
    expect(isTaskRunCancelledResponse("nope")).toBe(false);
  });
});
