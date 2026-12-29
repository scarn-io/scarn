import { beforeAll, describe, expect } from "bun:test";
import { parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { deriveProjectRunStatus } from "@scarn/core/pipeline-executions/project-runs/application/project-run-status";
import {
  isProjectRunInProgress,
  projectRunStatusValues,
} from "@scarn/core/pipeline-executions/project-runs/contracts/project-runs-contracts";
import { concurrentTest, unwrapAsync } from "tests/utils";
import {
  apiClient,
  appContext,
  createRunsProject,
  listRuns,
  type RunsProject,
} from "./project-runs-test-support";
import {
  seedPipelineRunCases,
  seedTaskAndChatCases,
} from "./project-runs-cases";

/**
 * The status the reader derives in SQL (which filters, tabs and counts use)
 * agrees with the one the use case derives on the hydrated row, for every
 * seeded case and every kind of viewer.
 */
describe("project runs: SQL and hydrated statuses agree", () => {
  let project: RunsProject;

  beforeAll(async () => {
    project = await createRunsProject();
    await seedPipelineRunCases(project);
    await seedTaskAndChatCases(project);
  });

  const sqlStatuses = async (viewerUserId: string | null) => {
    const keys = await appContext.projectRunsReader.listPage(
      {
        projectId: project.projectId,
        viewerUserId: viewerUserId === null ? null : parseUuidV7(viewerUserId),
        actorUserId: project.owner.userId as never,
      },
      { statuses: projectRunStatusValues, sort: "updated-desc", limit: 100 },
    );
    return new Map(keys.map((key) => [key.id, key.status]));
  };

  for (const viewer of ["owner", "member"] as const) {
    concurrentTest(`as the ${viewer}`, async () => {
      const userId = project[viewer].userId;
      const [page, statuses] = await Promise.all([
        listRuns(project[viewer], project.projectId),
        sqlStatuses(userId),
      ]);
      expect(page.runs).toHaveLength(19);
      expect(
        page.runs.map((run) => [run.id, run.type, statuses.get(run.id)]),
      ).toEqual(page.runs.map((run) => [run.id, run.type, run.status]));
    });
  }

  for (const viewer of ["owner", "member"] as const) {
    concurrentTest(
      `the in-progress tab holds what isProjectRunInProgress does, never needs-you, as the ${viewer}`,
      async () => {
        const [all, inProgress] = await Promise.all([
          listRuns(project[viewer], project.projectId),
          listRuns(project[viewer], project.projectId, {
            status: "in-progress",
          }),
        ]);
        expect(inProgress.runs.map((run) => run.id)).toEqual(
          all.runs
            .filter((run) => isProjectRunInProgress(run.status))
            .map((run) => run.id),
        );
        expect(all.runs.some((run) => run.status === "needs-you")).toBe(true);
        expect(inProgress.runs.some((run) => run.status === "needs-you")).toBe(
          false,
        );
        expect(inProgress.counts.overall.inProgress).toBe(
          inProgress.runs.length,
        );
      },
    );
  }

  concurrentTest("SQL outcomes agree with the hydrated ones", async () => {
    const [page, keys] = await Promise.all([
      listRuns(project.owner, project.projectId),
      appContext.projectRunsReader.listPage(
        {
          projectId: project.projectId,
          viewerUserId: parseUuidV7(project.owner.userId),
          actorUserId: parseUuidV7(project.owner.userId),
        },
        { statuses: projectRunStatusValues, sort: "updated-desc", limit: 100 },
      ),
    ]);
    const outcomes = new Map(keys.map((key) => [key.id, key.outcome]));
    expect(page.runs.some((run) => run.outcome !== null)).toBe(true);
    expect(page.runs.map((run) => [run.id, outcomes.get(run.id)])).toEqual(
      page.runs.map((run) => [run.id, run.outcome]),
    );
  });

  concurrentTest("as a guest, whom nothing waits on", async () => {
    const statuses = await sqlStatuses(null);
    expect([...statuses.values()]).not.toContain("needs-you");
    expect(statuses.size).toBe(19);
  });

  concurrentTest(
    "each pipeline row agrees with the run's detail view",
    async () => {
      const page = await listRuns(project.owner, project.projectId);
      const pipelineRows = page.runs.filter((run) => run.type === "pipeline");
      expect(pipelineRows).toHaveLength(8);
      for (const row of pipelineRows) {
        const detail = await unwrapAsync(
          apiClient.api["pipeline-executions"]({
            pipelineExecutionId: row.id,
          }).get({ headers: { ...project.owner.authHeaders } }),
        );
        expect({
          status: row.status,
          title: row.title,
          openNodeIds: row.openNodeIds,
          startedBy: row.startedBy,
          whatRan: row.whatRan,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
        }).toEqual({
          status: deriveProjectRunStatus({
            type: "pipeline",
            status: detail.status,
            waitingFor: detail.waitingFor,
            endNodeId: detail.endNodeId,
            waitingOnYou: row.waitingOnYou,
          }),
          title: detail.workItemTitle ?? row.whatRan.name,
          openNodeIds: [
            ...new Set(
              detail.visits
                .filter(
                  (visit) =>
                    visit.status === "active" || visit.status === "waiting",
                )
                .map((visit) => visit.nodeId),
            ),
          ],
          startedBy: detail.startedBy,
          whatRan: {
            kind: "pipeline",
            id: detail.pipelineDefinitionId,
            name: row.whatRan.name,
          },
          createdAt: detail.createdAt,
          updatedAt: detail.updatedAt,
        });
      }
    },
  );
});
