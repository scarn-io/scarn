/**
 * A seal the server refuses with a "wait" 409 is retried with backoff until
 * it goes through or the wait budget runs out; every other failure is
 * thrown at once.
 */
import { describe, expect, test } from "bun:test";
import {
  retrySealWhileBlocked,
  SEAL_BLOCKED_FIRST_DELAY_MS,
  SEAL_BLOCKED_MAX_DELAY_MS,
  sealBlockedCode,
} from "../../../../src/work/task-run/application/retry-seal-while-blocked";

const problem = (status: number, code?: string) =>
  new Error(JSON.stringify({ type: "about:blank", status, code }));

const inFlight = () => problem(409, "MANAGED_OPERATION_IN_FLIGHT");

function fakeClock() {
  let nowMs = 0;
  const sleeps: number[] = [];
  return {
    sleeps,
    now: () => nowMs,
    sleep: (ms: number) => {
      sleeps.push(ms);
      nowMs += ms;
      return Promise.resolve();
    },
  };
}

async function captureError(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("Expected the call to fail");
}

function failingTimes(times: number, error: () => Error) {
  let calls = 0;
  const seal = () => {
    calls += 1;
    return calls <= times ? Promise.reject(error()) : Promise.resolve("sealed");
  };
  return { seal, calls: () => calls };
}

describe("sealBlockedCode", () => {
  test("recognises the two wait codes on a 409", () => {
    expect(sealBlockedCode(inFlight())).toBe("MANAGED_OPERATION_IN_FLIGHT");
    expect(
      sealBlockedCode(problem(409, "MANAGED_CONNECTION_REFRESH_PENDING")),
    ).toBe("MANAGED_CONNECTION_REFRESH_PENDING");
  });

  test("ignores other 409s, other statuses and non-problem errors", () => {
    expect(sealBlockedCode(problem(409))).toBeNull();
    expect(sealBlockedCode(problem(409, "TASK_OWNERSHIP_CONFLICT"))).toBeNull();
    expect(
      sealBlockedCode(problem(503, "MANAGED_OPERATION_IN_FLIGHT")),
    ).toBeNull();
    expect(sealBlockedCode(new Error("socket hang up"))).toBeNull();
    expect(sealBlockedCode("MANAGED_OPERATION_IN_FLIGHT")).toBeNull();
  });
});

describe("retrySealWhileBlocked", () => {
  test("retries a blocked seal with doubling delays until it goes through", async () => {
    const clock = fakeClock();
    const { seal, calls } = failingTimes(3, inFlight);
    const blocked: number[] = [];

    const result = await retrySealWhileBlocked(seal, {
      ...clock,
      onBlocked: ({ attempt }) => blocked.push(attempt),
    });

    expect(result).toBe("sealed");
    expect(calls()).toBe(4);
    expect(blocked).toEqual([1, 2, 3]);
    expect(clock.sleeps).toEqual([
      SEAL_BLOCKED_FIRST_DELAY_MS,
      SEAL_BLOCKED_FIRST_DELAY_MS * 2,
      SEAL_BLOCKED_FIRST_DELAY_MS * 4,
    ]);
  });

  test("caps the delay between retries", async () => {
    const clock = fakeClock();
    const { seal } = failingTimes(10, inFlight);

    await retrySealWhileBlocked(seal, clock);

    expect(Math.max(...clock.sleeps)).toBe(SEAL_BLOCKED_MAX_DELAY_MS);
  });

  test("throws any other error without retrying", async () => {
    const clock = fakeClock();
    const revoked = problem(409, "TASK_OWNERSHIP_CONFLICT");
    const { seal, calls } = failingTimes(1, () => revoked);

    expect(await captureError(retrySealWhileBlocked(seal, clock))).toBe(
      revoked,
    );
    expect(calls()).toBe(1);
    expect(clock.sleeps).toEqual([]);
  });

  test("gives up with the last 409 once the wait budget is spent", async () => {
    const clock = fakeClock();
    const { seal } = failingTimes(Number.POSITIVE_INFINITY, inFlight);

    const error = await captureError(
      retrySealWhileBlocked(seal, { ...clock, maxWaitMs: 1_000 }),
    );

    expect(sealBlockedCode(error)).toBe("MANAGED_OPERATION_IN_FLIGHT");
    expect(clock.sleeps.reduce((sum, ms) => sum + ms, 0)).toBe(1_000);
  });
});
