import { beforeAll, describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import { identityUsers } from "@scarn/core/organizations/organization/infra/identity-org-read-model";
import { runsQueryVocabularyOf } from "@scarn/core/pipeline-executions/project-runs/contracts/project-runs-query-vocabulary";
import { getDb } from "@/lib/db";
import { concurrentTest } from "tests/utils";
import {
  createRunsProject,
  listRuns,
  seedAutomation,
  seedPipeline,
  seedRun,
  seedStepDefinition,
  seedTask,
  seedVisit,
  seedWorkItem,
  type RunsProject,
} from "./project-runs-test-support";

const usernameOf = async (userId: string): Promise<string> => {
  const [row] = await getDb()
    .select({ username: identityUsers.username })
    .from(identityUsers)
    .where(eq(identityUsers.id, userId));
  if (!row?.username) throw new Error(`No username for ${userId}`);
  return row.username;
};

/**
 * The counts with a query: buckets ignore `is:`/`status:`, each facet value
 * ignores its own qualifier, and `no:item` and dates narrow every count.
 */
describe("project runs: facet counts", () => {
  let project: RunsProject;
  let ownerName: string;
  let memberName: string;

  beforeAll(async () => {
    project = await createRunsProject();
    const { projectId, owner, member } = project;
    const review = await seedPipeline(projectId, "Review");
    const deploy = await seedPipeline(projectId, "Deploy");
    const triage = await seedStepDefinition(projectId, "Triage");
    const automationId = await seedAutomation(projectId, "Nightly");
    const item = await seedWorkItem({ projectId, title: "Story" });
    ownerName = await usernameOf(owner.userId);
    memberName = await usernameOf(member.userId);
    const running = await seedRun({
      projectId,
      pipeline: review,
      workItemId: item.id,
      status: "active",
      minute: 1,
      triggeredByUserId: owner.userId,
    });
    await seedVisit({
      runId: running,
      nodeId: "build",
      nodeKind: "step",
      status: "active",
    });
    await seedRun({
      projectId,
      pipeline: deploy,
      workItemId: null,
      status: "failed",
      minute: 2,
      error: { name: "Boom", message: "It blew up" },
      automationId,
    });
    await seedTask({
      projectId,
      workItemId: item.id,
      status: "queued",
      minute: 3,
      startedByUserId: member.userId,
    });
    await seedTask({
      projectId,
      workItemId: item.id,
      status: "succeeded",
      minute: 4,
      stepDefinitionId: triage,
      startedByUserId: member.userId,
    });
    await seedRun({
      projectId,
      pipeline: review,
      workItemId: null,
      status: "succeeded",
      minute: 5,
    });
  });

  const countsOf = async (query: string) =>
    (await listRuns(project.owner, project.projectId, { query })).counts;

  const pairs = (entries: readonly { label: string; count: number }[]) =>
    entries.map((entry) => [entry.label, entry.count]);

  concurrentTest("buckets ignore is: and status:", async () => {
    const counts = await countsOf("is:finished");
    expect(counts.buckets).toEqual({
      "needs-you": 0,
      "in-progress": 2,
      finished: 3,
    });
    expect(counts.total).toBe(3);
    expect(counts.statuses).toMatchObject({ done: 2, failed: 1, queued: 2 });
    expect((await countsOf("status:failed")).buckets.finished).toBe(3);
  });

  concurrentTest("kind: counts ignore kind: but not is:", async () => {
    const counts = await countsOf("kind:pipeline is:finished");
    expect(pairs(counts.kinds)).toEqual([
      ["pipeline", 2],
      ["step", 1],
      ["task", 0],
    ]);
    expect(counts.whatRan.map((entry) => entry.whatRan.name)).toEqual([
      "Deploy",
      "Review",
    ]);
    expect(counts.buckets).toEqual({
      "needs-you": 0,
      "in-progress": 1,
      finished: 2,
    });
  });

  concurrentTest("pipeline: counts ignore pipeline:", async () => {
    const counts = await countsOf("pipeline:Review");
    expect(
      counts.whatRan.map((entry) => [entry.whatRan.name, entry.count]),
    ).toEqual([
      ["Deploy", 1],
      ["Review", 2],
      ["Triage", 1],
      ["Task", 1],
    ]);
    expect(pairs(counts.kinds)).toEqual([
      ["pipeline", 2],
      ["step", 0],
      ["task", 0],
    ]);
    expect(counts.total).toBe(2);
  });

  concurrentTest("by: people are labelled by username", async () => {
    const counts = await countsOf(`by:${memberName}`);
    expect(
      pairs(counts.startedByUsers).sort(([left], [right]) =>
        String(left).localeCompare(String(right)),
      ),
    ).toEqual(
      [
        [ownerName, 1],
        [memberName, 2],
      ].sort(([left], [right]) => String(left).localeCompare(String(right))),
    );
    expect(counts.buckets).toEqual({
      "needs-you": 0,
      "in-progress": 1,
      finished: 1,
    });
    expect(
      counts.startedBy.find((entry) => entry.label === "Nightly")?.count,
    ).toBe(1);
  });

  concurrentTest("outcome: counts ignore outcome:", async () => {
    const counts = await countsOf("outcome:Boom kind:pipeline");
    expect(pairs(counts.outcomes)).toEqual([["Boom", 1]]);
    expect(pairs(counts.kinds)).toEqual([
      ["pipeline", 1],
      ["step", 0],
      ["task", 0],
    ]);
    expect(counts.total).toBe(1);
  });

  concurrentTest("no:item narrows every count", async () => {
    const counts = await countsOf("no:item");
    expect(counts.buckets).toEqual({
      "needs-you": 0,
      "in-progress": 0,
      finished: 2,
    });
    expect(pairs(counts.kinds)).toEqual([
      ["pipeline", 2],
      ["step", 0],
      ["task", 0],
    ]);
    expect(counts.startedByUsers).toEqual([]);
  });

  concurrentTest("the counts give the suggestion vocabulary", async () => {
    const vocabulary = runsQueryVocabularyOf(await countsOf(""));
    expect(vocabulary.pipelines?.map((option) => option)).toEqual([
      { value: "Deploy", hint: "1 run" },
      { value: "Review", hint: "2 runs" },
    ]);
    expect(vocabulary.steps).toEqual([{ value: "Triage", hint: "1 run" }]);
    expect(vocabulary.automations).toEqual([
      { value: "Nightly", hint: "1 run" },
    ]);
    expect(vocabulary.outcomes).toEqual([{ value: "Boom", hint: "1 run" }]);
    expect(vocabulary.people?.map((option) => option)).toHaveLength(2);
  });
});
