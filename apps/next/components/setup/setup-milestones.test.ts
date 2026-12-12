/**
 * The onboarding milestones: only the viewer's own machines count, an
 * unknown state hedges instead of reading as offline, and setup is ready once
 * an own machine is online with an AI provider.
 */
import { describe, expect, test } from "bun:test";
import type { ProjectSetupStatusContract } from "@scarn/api/frontend-contracts";
import {
  deriveSetupMilestones,
  setupBuilderPath,
  type SetupMilestone,
  type SetupMilestoneId,
} from "./setup-milestones";

type Machine = ProjectSetupStatusContract["mine"][number];

const machine = (
  name: string,
  online: boolean | null,
  providers: string[] = [],
): Machine => ({
  machineId: `m-${name}`,
  name,
  online,
  providers: { ids: providers, defaultModel: null },
});

const status = (
  mine: Machine[],
  othersOnline = 0,
): ProjectSetupStatusContract => ({
  project: { createdAt: "2026-12-11T10:00:00.000Z", origin: null },
  presence:
    mine.some((m) => m.online) || othersOnline > 0 ? "online" : "offline",
  mine,
  others: { online: othersOnline },
  firstPipelinePublished: false,
});

const byId = (
  progress: ReturnType<typeof deriveSetupMilestones>,
  id: SetupMilestoneId,
): SetupMilestone => {
  const found = progress.milestones.find((m) => m.id === id);
  if (!found) throw new Error(`no ${id} milestone`);
  return found;
};

const states = (progress: ReturnType<typeof deriveSetupMilestones>) =>
  progress.milestones.map((m) => `${m.id}:${m.state}`);

describe("deriveSetupMilestones", () => {
  test("with no machine yet it waits for the terminal and asks for scarn init", () => {
    const progress = deriveSetupMilestones(status([]), "offline");

    expect(states(progress)).toEqual([
      "signed-in:done",
      "project:done",
      "worker:waiting",
      "ai:pending",
    ]);
    expect(byId(progress, "worker").label).toBe(
      "Worker online · waiting for your terminal",
    );
    expect(progress.next?.command).toBe("scarn init");
    expect(progress.ready).toBe(false);
  });

  test("a teammate's online machine does not complete Worker online", () => {
    const progress = deriveSetupMilestones(status([], 2), "online");

    expect(byId(progress, "worker").state).toBe("waiting");
    expect(progress.ready).toBe(false);
  });

  test("a known but offline machine asks for scarn work", () => {
    const progress = deriveSetupMilestones(
      status([machine("connor-mbp", false, ["anthropic"])]),
      "offline",
    );

    expect(byId(progress, "worker").label).toBe(
      "Worker online · waiting for your machine",
    );
    expect(progress.next?.command).toBe("scarn work");
    expect(progress.ready).toBe(false);
  });

  test("an online machine without a provider asks to run scarn init again", () => {
    const progress = deriveSetupMilestones(
      status([machine("connor-mbp", true)]),
      "online",
    );

    expect(states(progress)).toEqual([
      "signed-in:done",
      "project:done",
      "worker:done",
      "ai:waiting",
    ]);
    expect(byId(progress, "worker").label).toBe("connor-mbp is online");
    expect(progress.next?.command).toBe("scarn init");
    expect(progress.next?.hint).toContain("again");
    expect(progress.ready).toBe(false);
  });

  test("an online machine with a provider is ready", () => {
    const progress = deriveSetupMilestones(
      status([
        machine("old-laptop", false, ["openai"]),
        machine("connor-mbp", true, ["anthropic"]),
      ]),
      "online",
    );

    expect(states(progress)).toEqual([
      "signed-in:done",
      "project:done",
      "worker:done",
      "ai:done",
    ]);
    expect(byId(progress, "worker").label).toBe("connor-mbp is online");
    expect(byId(progress, "ai").label).toBe("AI connected · anthropic");
    expect(progress.next).toBeNull();
    expect(progress.ready).toBe(true);
  });

  test("an offline machine's providers don't make it ready", () => {
    const progress = deriveSetupMilestones(
      status([machine("connor-mbp", false, ["anthropic"])]),
      "offline",
    );

    expect(byId(progress, "ai").state).toBe("pending");
    expect(progress.ready).toBe(false);
  });

  test("an unknown read hedges and never says offline", () => {
    for (const progress of [
      deriveSetupMilestones(null, "unknown"),
      deriveSetupMilestones(
        status([machine("connor-mbp", null, ["anthropic"])]),
        "unknown",
      ),
    ]) {
      const worker = byId(progress, "worker");
      expect(worker.state).toBe("waiting");
      expect(worker.label).toBe(
        "Worker online · can't see your machines right now",
      );
      expect(worker.label).not.toContain("offline");
      expect(progress.ready).toBe(false);
    }
  });
});

test("setupBuilderPath points at the pipeline builder with the welcome", () => {
  expect(setupBuilderPath("connor", "api")).toBe(
    "/connor/api/pipelines/new?welcome=1",
  );
});
