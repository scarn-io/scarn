import { beforeAll, describe, expect } from "bun:test";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { concurrentTest } from "tests/utils";
import {
  createRunsProject,
  listRuns,
  type RunsProject,
} from "./project-runs-test-support";
import {
  seedPipelineRunCases,
  seedTaskAndChatCases,
} from "./project-runs-cases";

/** The Runs list's tab and sidebar counts. */
describe("project runs: counts", () => {
  let project: RunsProject;
  let pipelineId: UuidV7;
  let stepDefinitionId: UuidV7;
  let automationId: UuidV7;

  beforeAll(async () => {
    project = await createRunsProject();
    pipelineId = (await seedPipelineRunCases(project)).pipeline.id;
    ({ stepDefinitionId, automationId } = await seedTaskAndChatCases(project));
  });

  concurrentTest("counts each tab and facet for the viewer", async () => {
    const { counts } = await listRuns(project.owner, project.projectId, {
      status: "finished",
      limit: 1,
    });
    expect(counts.buckets).toEqual({
      "needs-you": 4,
      "in-progress": 6,
      finished: 9,
    });
    expect(counts.total).toBe(9);
    expect(counts.overall).toEqual({ inProgress: 6, needsYou: true });
    expect(counts.startedBy).toEqual([
      { filter: "me", label: "You", inProgress: 1, needsYou: true, count: 1 },
      {
        filter: automationId,
        label: "Nightly triage",
        inProgress: 0,
        needsYou: false,
        count: 1,
      },
    ]);
    expect(counts.whatRan).toEqual([
      {
        filter: pipelineId,
        whatRan: { kind: "pipeline", id: pipelineId, name: "Review" },
        inProgress: 2,
        needsYou: true,
        count: 4,
      },
      {
        filter: stepDefinitionId,
        whatRan: { kind: "step", id: stepDefinitionId, name: "Triage" },
        inProgress: 0,
        needsYou: false,
        count: 1,
      },
      {
        filter: "task",
        whatRan: { kind: "task", name: "Task" },
        inProgress: 4,
        needsYou: true,
        count: 4,
      },
    ]);
  });

  concurrentTest(
    "tabs follow every filter; a facet ignores only its own",
    async () => {
      const { counts } = await listRuns(project.owner, project.projectId, {
        whatRan: "task",
      });
      expect(counts.buckets).toEqual({
        "needs-you": 2,
        "in-progress": 4,
        finished: 4,
      });
      expect(counts.overall.inProgress).toBe(6);
      expect(counts.startedBy[0]).toEqual({
        filter: "me",
        label: "You",
        inProgress: 1,
        needsYou: true,
        count: 3,
      });
      expect(counts.whatRan.map((entry) => entry.filter)).toContain(pipelineId);
    },
  );

  concurrentTest("another member's needs-you differs", async () => {
    const { counts } = await listRuns(project.member, project.projectId);
    expect(counts.buckets["needs-you"]).toBe(1);
    expect(counts.buckets["in-progress"]).toBe(9);
    expect(counts.overall.inProgress).toBe(9);
  });

  concurrentTest("a run that needs the viewer is not in progress", async () => {
    const needsYou = await listRuns(project.owner, project.projectId, {
      status: "needs-you",
    });
    const inProgress = await listRuns(project.owner, project.projectId, {
      status: "in-progress",
    });
    const inProgressIds = new Set(inProgress.runs.map((run) => run.id));
    expect(needsYou.runs.length).toBeGreaterThan(0);
    for (const run of needsYou.runs) {
      expect(inProgressIds.has(run.id)).toBe(false);
    }
    const open = await listRuns(project.owner, project.projectId, {
      status: "open",
    });
    expect(open.runs.map((run) => run.id)).toEqual(
      inProgress.runs.map((run) => run.id),
    );
  });
});
