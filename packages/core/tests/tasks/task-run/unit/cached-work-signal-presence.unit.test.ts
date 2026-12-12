import { describe, expect, test } from "bun:test";
import type { TimeProvider } from "@/lib/time-provider";
import type {
  ConnectedMachinesRead,
  WorkSignalPresence,
} from "@/tasks/task-run/application/work-signal";
import { CachedWorkSignalPresence } from "@/tasks/task-run/infra/cached-work-signal-presence";

const START = new Date("2026-12-11T12:00:00.000Z").getTime();

const movableClock = () => {
  let now = START;
  const clock: TimeProvider = {
    now: () => new Date(now),
    nowIso: () => new Date(now).toISOString(),
  };
  return {
    clock,
    advance: (ms: number) => {
      now += ms;
    },
  };
};

const countingSource = (reads: ConnectedMachinesRead[]) => {
  const calls: string[] = [];
  const source: WorkSignalPresence = {
    readConnectedMachines: (projectId) => {
      calls.push(projectId);
      return Promise.resolve(
        reads[calls.length - 1] ?? { status: "unavailable" },
      );
    },
  };
  return { calls, source };
};

describe("CachedWorkSignalPresence", () => {
  test("reuses a project's read within the TTL", async () => {
    const { clock, advance } = movableClock();
    const { calls, source } = countingSource([
      { status: "ok", machineIds: ["m-1"] },
    ]);
    const cache = new CachedWorkSignalPresence(source, clock, { ttlMs: 5000 });

    const first = await cache.readConnectedMachines("p");
    advance(4999);
    const second = await cache.readConnectedMachines("p");

    expect(first).toEqual({ status: "ok", machineIds: ["m-1"] });
    expect(second).toEqual(first);
    expect(calls).toEqual(["p"]);
  });

  test("reads again once the TTL passes", async () => {
    const { clock, advance } = movableClock();
    const { calls, source } = countingSource([
      { status: "ok", machineIds: [] },
      { status: "ok", machineIds: ["m-2"] },
    ]);
    const cache = new CachedWorkSignalPresence(source, clock, { ttlMs: 5000 });

    await cache.readConnectedMachines("p");
    advance(5000);
    const read = await cache.readConnectedMachines("p");

    expect(read).toEqual({ status: "ok", machineIds: ["m-2"] });
    expect(calls).toEqual(["p", "p"]);
  });

  test("keeps projects apart and shares concurrent reads", async () => {
    const { clock } = movableClock();
    const { calls, source } = countingSource([]);
    const cache = new CachedWorkSignalPresence(source, clock);

    await Promise.all([
      cache.readConnectedMachines("a"),
      cache.readConnectedMachines("a"),
      cache.readConnectedMachines("b"),
    ]);

    expect(calls).toEqual(["a", "b"]);
  });
});
