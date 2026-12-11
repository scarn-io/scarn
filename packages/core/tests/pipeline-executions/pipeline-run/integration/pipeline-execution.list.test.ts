/**
 * `GET /pipeline-executions` filters, orders and pages in SQL, and
 * `GET /pipeline-executions/count` totals the same runs. Each summary is the
 * detail view's run minus its visits, lane groups and lanes.
 */
import { beforeAll, describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import {
  createUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import type { ListPipelineExecutionsQueryInput } from "@scarn/core/pipeline-executions/pipeline-run/contracts/pipeline-run-contracts";
import { getDb } from "@/lib/db";
import { pipelineRuns, taskRuns } from "@/lib/db/schema";
import { concurrentTest, unwrapAsync } from "tests/utils";
import {
  apiClient,
  at,
  createRunsProject,
  seedPipeline,
  seedRun,
  seedTask,
  seedVisit,
  seedWorkItem,
  type RunsProject,
} from "../../project-runs/integration/project-runs-test-support";

const FAR_FUTURE = new Date(Date.UTC(2999, 0, 1));

type Query = Omit<ListPipelineExecutionsQueryInput, "projectId">;

const listFor =
  (project: () => RunsProject) =>
  async (query: Query = {}) =>
    await unwrapAsync(
      apiClient.api["pipeline-executions"].get({
        query: { projectId: project().projectId, ...query },
        headers: { ...project().owner.authHeaders },
      }),
    );

const countFor =
  (project: () => RunsProject) =>
  async (query: Omit<Query, "sort" | "page" | "pageSize"> = {}) =>
    (
      await unwrapAsync(
        apiClient.api["pipeline-executions"].count.get({
          query: { projectId: project().projectId, ...query },
          headers: { ...project().owner.authHeaders },
        }),
      )
    ).total;

/** A step visit on `runId` whose Task's only run is `running` until `leaseExpiresAt`. */
const seedStepRunning = async (input: {
  project: RunsProject;
  workItemId: UuidV7;
  runId: UuidV7;
  leaseExpiresAt: Date;
}) => {
  const taskId = await seedTask({
    projectId: input.project.projectId,
    workItemId: input.workItemId,
    status: "running",
    minute: 0,
  });
  await getDb()
    .insert(taskRuns)
    .values({
      id: createUuidV7(),
      taskId,
      turn: 1,
      attempt: 1,
      projectId: input.project.projectId,
      workItemId: input.workItemId,
      status: "running",
      leaseExpiresAt: input.leaseExpiresAt,
      startedAt: at(0),
    });
  await seedVisit({
    runId: input.runId,
    nodeId: "build",
    nodeKind: "step",
    status: "active",
    taskId,
  });
};

describe("pipeline executions list: filters and paging", () => {
  let project: RunsProject;
  const list = listFor(() => project);
  const count = countFor(() => project);
  let targetWorkItemId: UuidV7;
  let otherPipelineId: UuidV7;
  const targetRunIds: UuidV7[] = [];
  const otherPipelineRunIds: UuidV7[] = [];
  const tiedRunIds: UuidV7[] = [];

  beforeAll(async () => {
    project = await createRunsProject();
    const pipeline = await seedPipeline(project.projectId);
    const otherPipeline = await seedPipeline(project.projectId, "Other");
    otherPipelineId = otherPipeline.id;
    targetWorkItemId = (await seedWorkItem({ projectId: project.projectId }))
      .id;
    const { id: busyWorkItemId } = await seedWorkItem({
      projectId: project.projectId,
    });
    for (let minute = 1; minute <= 27; minute += 1) {
      const onOther = minute % 9 === 0;
      const runId = await seedRun({
        projectId: project.projectId,
        pipeline: onOther ? otherPipeline : pipeline,
        workItemId: busyWorkItemId,
        status: "succeeded",
        minute,
      });
      if (onOther) {
        otherPipelineRunIds.push(runId);
      }
    }
    for (const minute of [5, 15, 25]) {
      targetRunIds.push(
        await seedRun({
          projectId: project.projectId,
          pipeline,
          workItemId: targetWorkItemId,
          status: "succeeded",
          minute,
        }),
      );
    }
    for (let index = 0; index < 3; index += 1) {
      tiedRunIds.push(
        await seedRun({
          projectId: project.projectId,
          pipeline,
          workItemId: busyWorkItemId,
          status: "failed",
          minute: 40,
        }),
      );
    }
  });

  concurrentTest(
    "pages a work item's runs when most of the project's are filtered out",
    async () => {
      const pages = await Promise.all(
        [1, 2, 3].map(
          async (page) =>
            await list({
              workItemId: targetWorkItemId,
              sort: "oldest",
              page,
              pageSize: 2,
            }),
        ),
      );

      expect(
        pages.map((page) => [
          page.items.map((item) => item.id),
          page.pagination,
        ]),
      ).toEqual([
        [targetRunIds.slice(0, 2), { page: 1, pageSize: 2, total: 3 }],
        [targetRunIds.slice(2), { page: 2, pageSize: 2, total: 3 }],
        [[], { page: 3, pageSize: 2, total: 3 }],
      ]);
      expect(await count({ workItemId: targetWorkItemId })).toBe(3);
    },
  );

  concurrentTest("filters by pipeline", async () => {
    const page = await list({ pipelineId: otherPipelineId, sort: "oldest" });

    expect(page.items.map((item) => item.id)).toEqual(otherPipelineRunIds);
    expect(page.pagination.total).toBe(3);
    expect(await count({ pipelineId: otherPipelineId })).toBe(3);
  });

  concurrentTest(
    "orders by creation time, then id, either way round",
    async () => {
      const [newest, oldest] = await Promise.all([
        list({ status: "failed", sort: "newest" }),
        list({ status: "failed", sort: "oldest" }),
      ]);
      const byId = [...tiedRunIds].sort();

      expect(oldest.items.map((item) => item.id)).toEqual(byId);
      expect(newest.items.map((item) => item.id)).toEqual([...byId].reverse());
    },
  );

  concurrentTest("totals every run and pages newest first", async () => {
    const page = await list({ pageSize: 4, page: 2 });

    expect(page.pagination.total).toBe(33);
    expect(page.items).toHaveLength(4);
    expect(page.items.map((item) => item.createdAt)).toEqual(
      [...page.items.map((item) => item.createdAt)].sort().reverse(),
    );
    expect(await count()).toBe(33);
  });
});

describe("pipeline executions list: display status", () => {
  let project: RunsProject;
  const list = listFor(() => project);
  const count = countFor(() => project);
  const ids = {} as Record<
    "running" | "lapsed" | "queued" | "waiting" | "succeeded",
    UuidV7
  >;

  beforeAll(async () => {
    project = await createRunsProject();
    const pipeline = await seedPipeline(project.projectId);
    const { id: workItemId } = await seedWorkItem({
      projectId: project.projectId,
    });
    const run = async (
      status: "active" | "waiting" | "succeeded",
      minute: number,
    ) =>
      await seedRun({
        projectId: project.projectId,
        pipeline,
        workItemId,
        status,
        minute,
      });
    ids.running = await run("active", 1);
    await seedStepRunning({
      project,
      workItemId,
      runId: ids.running,
      leaseExpiresAt: FAR_FUTURE,
    });
    ids.lapsed = await run("active", 2);
    await seedStepRunning({
      project,
      workItemId,
      runId: ids.lapsed,
      leaseExpiresAt: at(0),
    });
    ids.queued = await run("active", 3);
    ids.waiting = await run("waiting", 4);
    ids.succeeded = await run("succeeded", 5);
  });

  const cases = [
    ["running", ["running"]],
    ["queued", ["lapsed", "queued"]],
    ["waiting", ["waiting"]],
    ["succeeded", ["succeeded"]],
    ["failed", []],
  ] as const;

  for (const [status, expected] of cases) {
    concurrentTest(`lists and counts the ${status} runs`, async () => {
      const [page, total] = await Promise.all([
        list({ status, sort: "oldest" }),
        count({ status }),
      ]);

      expect(page.items.map((item) => [item.id, item.status])).toEqual(
        expected.map((key) => [ids[key], status]),
      );
      expect([page.pagination.total, total]).toEqual([
        expected.length,
        expected.length,
      ]);
    });
  }
});

describe("pipeline executions list: summaries", () => {
  let project: RunsProject;
  const list = listFor(() => project);
  const count = countFor(() => project);
  let unreadableRunId: UuidV7;

  beforeAll(async () => {
    project = await createRunsProject();
    const pipeline = await seedPipeline(project.projectId);
    const { id: workItemId } = await seedWorkItem({
      projectId: project.projectId,
      title: "Fix the flaky build",
    });
    const failed = await seedRun({
      projectId: project.projectId,
      pipeline,
      workItemId,
      status: "failed",
      minute: 1,
      triggeredByUserId: project.owner.userId,
    });
    await getDb()
      .update(pipelineRuns)
      .set({
        errorJson: {
          name: "Build.Broken",
          message: "tsc exited with 2",
          cause: { exitCode: 2 },
        },
        startedAt: at(1),
        completedAt: at(2),
      })
      .where(eq(pipelineRuns.id, failed));
    const cancelled = await seedRun({
      projectId: project.projectId,
      pipeline,
      workItemId,
      status: "cancelled",
      minute: 2,
    });
    await getDb()
      .update(pipelineRuns)
      .set({ cancelledByUserId: project.owner.userId as UuidV7 })
      .where(eq(pipelineRuns.id, cancelled));
    const waiting = await seedRun({
      projectId: project.projectId,
      pipeline,
      workItemId,
      status: "waiting",
      minute: 3,
    });
    await seedVisit({
      runId: waiting,
      nodeId: "approve",
      nodeKind: "wait",
      status: "waiting",
    });
    const running = await seedRun({
      projectId: project.projectId,
      pipeline,
      workItemId,
      status: "active",
      minute: 4,
    });
    await seedStepRunning({
      project,
      workItemId,
      runId: running,
      leaseExpiresAt: FAR_FUTURE,
    });
    unreadableRunId = await seedRun({
      projectId: project.projectId,
      pipeline,
      workItemId,
      status: "failed",
      minute: 5,
    });
    await getDb()
      .update(pipelineRuns)
      .set({ errorJson: "a bare string" })
      .where(eq(pipelineRuns.id, unreadableRunId));
  });

  concurrentTest("each summary matches the run's detail view", async () => {
    const page = await list({ sort: "oldest" });

    expect(page.items).toHaveLength(4);
    for (const item of page.items) {
      const {
        visits,
        laneGroups,
        lanes,
        input,
        output,
        alsoMatched,
        ...detail
      } = await unwrapAsync(
        apiClient.api["pipeline-executions"]({
          pipelineExecutionId: item.id,
        }).get({ headers: { ...project.owner.authHeaders } }),
      );
      expect(laneGroups).toEqual([]);
      expect(lanes).toEqual([]);
      expect(input).toEqual({});
      expect(output).toBeNull();
      expect(alsoMatched).toEqual([]);
      expect(JSON.stringify(item)).toBe(
        JSON.stringify({
          ...detail,
          openNodeIds: [
            ...new Set(
              visits
                .filter(
                  (visit) =>
                    visit.status === "active" || visit.status === "waiting",
                )
                .map((visit) => visit.nodeId),
            ),
          ],
        }),
      );
    }
    expect(
      page.items.map((item) => [item.status, item.waitingFor, item.error]),
    ).toEqual([
      [
        "failed",
        null,
        {
          name: "Build.Broken",
          message: "tsc exited with 2",
          cause: { exitCode: 2 },
        },
      ],
      ["cancelled", null, null],
      ["waiting", "decision", null],
      ["running", null, null],
    ]);
  });

  concurrentTest(
    "leaves out a run whose stored error is unreadable",
    async () => {
      const [page, total] = await Promise.all([list(), count()]);

      expect(page.items.map((item) => item.id)).not.toContain(unreadableRunId);
      expect([page.pagination.total, total]).toEqual([4, 4]);
    },
  );
});
