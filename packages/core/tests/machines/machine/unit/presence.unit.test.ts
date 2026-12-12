import { describe, expect, test } from "bun:test";
import { RECENT_CLAIM_POLL_WINDOW_MS } from "@scarn/shared-core/work-polling";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import type { ProjectMachine } from "@/machines/machine/domain/machine";
import {
  deriveProjectPresence,
  type ProjectPresenceInput,
} from "@/machines/machine/domain/presence";

const NOW = new Date("2026-12-11T12:00:00.000Z");
const PROJECT_ID = createUuidV7();

const machine = (
  machineId: string,
  options: { userId?: UuidV7; lastPolledAt?: Date | null } = {},
): ProjectMachine => ({
  userId: options.userId ?? createUuidV7(),
  machineId,
  name: `${machineId}-host`,
  cliVersion: null,
  providers: { ids: [], defaultModel: null },
  createdAt: NOW,
  updatedAt: NOW,
  projectId: PROJECT_ID,
  lastPolledAt: options.lastPolledAt ?? null,
});

const derive = (overrides: Partial<ProjectPresenceInput>) =>
  deriveProjectPresence({
    machines: [],
    connectedMachineIds: [],
    pushConfigured: true,
    pushMeterExceeded: false,
    now: NOW,
    ...overrides,
  });

const msAgo = (ms: number) => new Date(NOW.getTime() - ms);

describe("deriveProjectPresence", () => {
  test("is online when any machine holds a socket", () => {
    const result = derive({
      machines: [machine("a"), machine("b")],
      connectedMachineIds: ["b"],
    });

    expect(result.presence).toBe("online");
    expect(result.machines.map((m) => m.online)).toEqual([false, true]);
  });

  test("counts a socket for every user's row with that machine id", () => {
    const result = derive({
      machines: [machine("same"), machine("same")],
      connectedMachineIds: ["same"],
    });

    expect(result.machines.map((m) => m.online)).toEqual([true, true]);
  });

  test("is offline when push is readable and no machine is connected or polling", () => {
    const result = derive({
      machines: [machine("a", { lastPolledAt: msAgo(RECENT_CLAIM_POLL_WINDOW_MS) })],
    });

    expect(result.presence).toBe("offline");
    expect(result.machines[0]?.online).toBe(false);
  });

  test("is offline with no machines at all", () => {
    expect(derive({}).presence).toBe("offline");
  });

  test("is unknown when push is not configured", () => {
    const result = derive({
      machines: [machine("a")],
      pushConfigured: false,
      connectedMachineIds: null,
    });

    expect(result.presence).toBe("unknown");
    expect(result.machines[0]?.online).toBeNull();
  });

  test("is unknown with no machines when push is not configured", () => {
    expect(
      derive({ pushConfigured: false, connectedMachineIds: null }).presence,
    ).toBe("unknown");
  });

  test("is unknown when the org is over its push meter", () => {
    const result = derive({
      machines: [machine("a")],
      pushMeterExceeded: true,
    });

    expect(result.presence).toBe("unknown");
    expect(result.machines[0]?.online).toBeNull();
  });

  test("is still online over the meter when a socket proves it", () => {
    const result = derive({
      machines: [machine("a")],
      connectedMachineIds: ["a"],
      pushMeterExceeded: true,
    });

    expect(result.presence).toBe("online");
  });

  test("is unknown when the DO read is unavailable", () => {
    const result = derive({
      machines: [machine("a")],
      connectedMachineIds: null,
    });

    expect(result.presence).toBe("unknown");
  });

  test("is unknown when a socketless machine polled claims within the window", () => {
    const result = derive({
      machines: [
        machine("polling", {
          lastPolledAt: msAgo(RECENT_CLAIM_POLL_WINDOW_MS - 1),
        }),
        machine("idle"),
      ],
    });

    expect(result.presence).toBe("unknown");
    expect(result.machines.map((m) => m.online)).toEqual([null, false]);
  });

  test("the window is 1.5 × the worker's default poll cap", () => {
    expect(RECENT_CLAIM_POLL_WINDOW_MS).toBe(15 * 60 * 1000);
  });
});
