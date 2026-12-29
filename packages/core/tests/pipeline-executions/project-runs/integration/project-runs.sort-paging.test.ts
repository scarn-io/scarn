import { beforeAll, describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type {
  ProjectRunsPageFilter,
  ProjectRunsScope,
} from "@scarn/core/pipeline-executions/project-runs/application/project-runs-reader";
import {
  projectRunStatusValues,
  projectRunsSortValues,
  type ProjectRunsSort,
} from "@scarn/core/pipeline-executions/project-runs/contracts/project-runs-contracts";
import { getDb } from "@/lib/db";
import { pipelineRuns, tasks } from "@/lib/db/schema";
import { concurrentTest } from "tests/utils";
import {
  appContext,
  at,
  createRunsProject,
  listRuns,
  listRunsError,
  seedAutomation,
  seedPipeline,
  seedRun,
  seedStepDefinition,
  seedTask,
  seedTaskRun,
  seedWorkItem,
  type RunsProject,
} from "./project-runs-test-support";

/**
 * The Runs list's orders and the reader's wider filters: excludes, kinds,
 * outcomes, ranges and rows without a work item.
 */
describe("project runs: sorts, cursors and wider filters", () => {
  let project: RunsProject;
  const ids = {} as Record<"a" | "b" | "c" | "d" | "e", UuidV7>;
  let review: Awaited<ReturnType<typeof seedPipeline>>;
  let deploy: Awaited<ReturnType<typeof seedPipeline>>;
  let workItemId: UuidV7;

  const touchRun = (id: UuidV7, minute: number) =>
    getDb()
      .update(pipelineRuns)
      .set({ updatedAt: at(minute) })
      .where(eq(pipelineRuns.id, id));

  const touchTask = (id: UuidV7, minute: number) =>
    getDb()
      .update(tasks)
      .set({ updatedAt: at(minute) })
      .where(eq(tasks.id, id));

  beforeAll(async () => {
    project = await createRunsProject();
    const { projectId, owner } = project;
    review = await seedPipeline(projectId, "Review");
    deploy = await seedPipeline(projectId, "Deploy");
    const stepDefinitionId = await seedStepDefinition(projectId, "Triage");
    const automationId = await seedAutomation(projectId, "Nightly");
    workItemId = (await seedWorkItem({ projectId, title: "Story" })).id;
    const other = await seedWorkItem({ projectId, title: "Other" });

    ids.a = await seedRun({
      projectId,
      pipeline: review,
      workItemId,
      status: "active",
      minute: 1,
      triggeredByUserId: owner.userId,
    });
    ids.b = await seedRun({
      projectId,
      pipeline: deploy,
      workItemId: null,
      status: "failed",
      minute: 2,
      error: { name: "Boom", message: "It blew up" },
      automationId,
    });
    ids.c = await seedTask({
      projectId,
      workItemId,
      status: "failed",
      minute: 3,
      prompt: "Fix the build",
    });
    await seedTaskRun({
      taskId: ids.c,
      projectId,
      workItemId,
      status: "failed",
      errorJson: { name: "Oops", message: "Nope" },
    });
    ids.d = await seedTask({
      projectId,
      workItemId: other.id,
      status: "succeeded",
      minute: 4,
      stepDefinitionId,
    });
    ids.e = await seedRun({
      projectId,
      pipeline: review,
      workItemId: null,
      status: "succeeded",
      minute: 5,
    });
    await Promise.all([
      touchRun(ids.a, 10),
      touchTask(ids.c, 9),
      touchRun(ids.b, 8),
      touchTask(ids.d, 7),
      touchRun(ids.e, 6),
    ]);
  });

  const ORDER: Record<ProjectRunsSort, ("a" | "b" | "c" | "d" | "e")[]> = {
    "updated-desc": ["a", "c", "b", "d", "e"],
    "updated-asc": ["e", "d", "b", "c", "a"],
    "created-desc": ["e", "d", "c", "b", "a"],
    "created-asc": ["a", "b", "c", "d", "e"],
  };

  for (const sort of projectRunsSortValues) {
    concurrentTest(`${sort} pages through every row in order`, async () => {
      const seen: UuidV7[] = [];
      let before: string | undefined;
      for (let page = 0; page < 3; page += 1) {
        const result = await listRuns(project.owner, project.projectId, {
          sort,
          limit: 2,
          ...(before === undefined ? {} : { before }),
        });
        seen.push(...result.runs.map((run) => run.id));
        before = result.nextCursor ?? undefined;
      }
      expect(before).toBeUndefined();
      expect(seen).toEqual(ORDER[sort].map((key) => ids[key]));
    });
  }

  concurrentTest("a cursor from another sort is refused", async () => {
    const first = await listRuns(project.owner, project.projectId, {
      limit: 2,
    });
    expect(first.nextCursor).not.toBeNull();
    expect(
      await listRunsError(project.owner, project.projectId, {
        sort: "created-desc",
        limit: 2,
        before: first.nextCursor ?? "",
      }),
    ).toMatchObject({ status: 422, code: "INVALID_PROJECT_RUNS_CURSOR" });
  });

  const scope = (): ProjectRunsScope => ({
    projectId: project.projectId,
    viewerUserId: parseUuidV7(project.owner.userId),
    actorUserId: parseUuidV7(project.owner.userId),
  });

  const keysOf = async (
    filter: Partial<ProjectRunsPageFilter>,
    scopeOverrides: Partial<ProjectRunsScope> = {},
  ) =>
    (
      await appContext.projectRunsReader.listPage(
        { ...scope(), ...scopeOverrides },
        {
          statuses: projectRunStatusValues,
          sort: "updated-desc",
          limit: 100,
          ...filter,
        },
      )
    ).map((key) => key.id);

  const idsOf = (...keys: ("a" | "b" | "c" | "d" | "e")[]) =>
    keys.map((key) => ids[key]);

  concurrentTest("notStatuses drops those statuses", async () => {
    expect(await keysOf({ notStatuses: ["failed"] })).toEqual(
      idsOf("a", "d", "e"),
    );
  });

  concurrentTest("whatRan takes several values and excludes", async () => {
    expect(await keysOf({ whatRan: { in: [review.id, deploy.id] } })).toEqual(
      idsOf("a", "b", "e"),
    );
    expect(await keysOf({ whatRan: { notIn: [review.id] } })).toEqual(
      idsOf("c", "b", "d"),
    );
    expect(await keysOf({ whatRan: { in: [] } })).toEqual([]);
  });

  concurrentTest("startedBy and startedByUserIds exclude", async () => {
    expect(await keysOf({ startedBy: { notIn: ["me"] } })).toEqual(
      idsOf("c", "b", "d", "e"),
    );
    expect(
      await keysOf({
        startedByUserIds: { in: [parseUuidV7(project.owner.userId)] },
      }),
    ).toEqual(idsOf("a"));
  });

  concurrentTest("noWorkItem keeps rows without a work item", async () => {
    expect(await keysOf({ noWorkItem: true })).toEqual(idsOf("b", "e"));
  });

  concurrentTest(
    "workItemId excludes an item, keeping rows with none",
    async () => {
      expect(await keysOf({}, { workItemId: { notIn: [workItemId] } })).toEqual(
        idsOf("b", "d", "e"),
      );
    },
  );

  concurrentTest("updated and created ranges", async () => {
    expect(await keysOf({ updated: { from: at(7), until: at(9) } })).toEqual(
      idsOf("b", "d"),
    );
    expect(await keysOf({ created: { from: at(4) } })).toEqual(idsOf("d", "e"));
    expect(await keysOf({ created: { until: at(2) } })).toEqual(idsOf("a"));
  });

  concurrentTest("kinds narrow to pipelines, steps or tasks", async () => {
    expect(await keysOf({ kinds: { in: ["step", "task"] } })).toEqual(
      idsOf("c", "d"),
    );
    expect(await keysOf({ kinds: { notIn: ["pipeline", "task"] } })).toEqual(
      idsOf("d"),
    );
  });

  concurrentTest("outcomes match error codes and exclude", async () => {
    expect(await keysOf({ outcomes: { in: ["Boom", "Oops"] } })).toEqual(
      idsOf("c", "b"),
    );
    expect(await keysOf({ outcomes: { notIn: ["Boom"] } })).toEqual(
      idsOf("a", "c", "d", "e"),
    );
  });
});
