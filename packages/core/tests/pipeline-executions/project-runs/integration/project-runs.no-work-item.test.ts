import { beforeAll, describe, expect } from "bun:test";
import type { UuidV7 } from "@/common/contracts/uuid-v7";
import { concurrentTest } from "tests/utils";
import {
  createRunsProject,
  listRuns,
  seedOpenQuestion,
  seedPipeline,
  seedRun,
  seedVisit,
  type RunsProject,
} from "./project-runs-test-support";
import { byId } from "./project-runs-cases";

/** Pipeline runs that aren't about any work item, in the Runs list. */
describe("project runs: a run with no work item", () => {
  let project: RunsProject;
  let waitingId: UuidV7;
  let doneId: UuidV7;

  beforeAll(async () => {
    project = await createRunsProject();
    const { projectId } = project;
    const pipeline = await seedPipeline(projectId, "Nightly sweep");
    waitingId = await seedRun({
      projectId,
      pipeline,
      workItemId: null,
      status: "waiting",
      triggeredByUserId: project.member.userId,
      minute: 1,
    });
    const askVisit = await seedVisit({
      runId: waitingId,
      nodeId: "ask",
      nodeKind: "wait",
      status: "waiting",
    });
    await seedOpenQuestion({
      projectId,
      workItemId: null,
      runId: waitingId,
      visitId: askVisit,
      body: "Which shard should go first?",
    });
    doneId = await seedRun({
      projectId,
      pipeline,
      workItemId: null,
      status: "succeeded",
      endNodeId: "done",
      minute: 2,
    });
  });

  concurrentTest(
    "is a row titled by its pipeline, waiting on its starter",
    async () => {
      const rows = byId(await listRuns(project.member, project.projectId));
      expect(rows.get(waitingId)).toMatchObject({
        type: "pipeline",
        title: "Nightly sweep",
        workItem: null,
        status: "needs-you",
        statusLine: "Which shard should go first?",
        waitingOnYou: true,
      });
      expect(
        rows.get(waitingId)?.waitingOn.map((person) => person.userId),
      ).toEqual([project.member.userId as never]);
      expect(rows.get(doneId)).toMatchObject({
        title: "Nightly sweep",
        workItem: null,
        status: "done",
      });
    },
  );

  concurrentTest("waits on no one else", async () => {
    const rows = byId(await listRuns(project.owner, project.projectId));
    expect(rows.get(waitingId)).toMatchObject({
      status: "waiting",
      waitingOnYou: false,
    });
  });

  concurrentTest("search matches the pipeline and the question", async () => {
    const byPipeline = await listRuns(project.owner, project.projectId, {
      q: "nightly",
    });
    expect(byPipeline.runs.map((run) => run.id).sort()).toEqual(
      [waitingId, doneId].sort() as never,
    );
    const byQuestion = await listRuns(project.owner, project.projectId, {
      q: "shard",
    });
    expect(byQuestion.runs.map((run) => run.id)).toEqual([waitingId as never]);
  });
});
