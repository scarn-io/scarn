/** What the machine hint says for each setup status, and that it never guesses offline. */
import { describe, expect, test } from "bun:test";
import type { ProjectSetupStatusContract } from "@scarn/api/frontend-contracts";
import {
  machinePresenceHint,
  teammatesOnlineLabel,
} from "./machine-presence-hint";

const machine = (online: boolean | null) => ({
  machineId: "m1",
  name: "laptop",
  online,
  providers: { ids: ["anthropic"], defaultModel: null },
});

const status = (
  presence: ProjectSetupStatusContract["presence"],
  {
    mine = [],
    others = 0,
  }: {
    mine?: ProjectSetupStatusContract["mine"];
    others?: number;
  } = {},
): ProjectSetupStatusContract => ({
  project: { createdAt: null, origin: null },
  presence,
  mine,
  others: { online: others },
  firstPipelinePublished: false,
});

describe("machinePresenceHint", () => {
  test("says nothing before the first read answers", () => {
    expect(
      machinePresenceHint({ status: null, presence: "unknown", loaded: false }),
    ).toBeNull();
  });

  test("a confirmed offline warns", () => {
    expect(
      machinePresenceHint({
        status: status("offline"),
        presence: "offline",
        loaded: true,
      }),
    ).toEqual({ kind: "offline" });
  });

  test("unknown hedges", () => {
    expect(
      machinePresenceHint({
        status: status("unknown"),
        presence: "unknown",
        loaded: true,
      }),
    ).toEqual({ kind: "unknown" });
  });

  test("a failed read hedges, even over an earlier offline", () => {
    expect(
      machinePresenceHint({
        status: status("offline"),
        presence: "unknown",
        loaded: true,
      }),
    ).toEqual({ kind: "unknown" });
    expect(
      machinePresenceHint({ status: null, presence: "unknown", loaded: true }),
    ).toEqual({ kind: "unknown" });
  });

  test("online through teammates only shows their count", () => {
    expect(
      machinePresenceHint({
        status: status("online", { mine: [machine(false)], others: 2 }),
        presence: "online",
        loaded: true,
      }),
    ).toEqual({ kind: "teammates", count: 2 });
  });

  test("online through the viewer's own machine says nothing", () => {
    expect(
      machinePresenceHint({
        status: status("online", { mine: [machine(true)], others: 3 }),
        presence: "online",
        loaded: true,
      }),
    ).toBeNull();
  });
});

describe("teammatesOnlineLabel", () => {
  test("is singular for one and plural otherwise", () => {
    expect(teammatesOnlineLabel(1)).toBe("1 teammate's machine online");
    expect(teammatesOnlineLabel(2)).toBe("2 teammates' machines online");
  });
});
