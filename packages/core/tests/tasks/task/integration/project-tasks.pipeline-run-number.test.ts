import { beforeAll, describe, expect } from "bun:test";
import { createApp } from "@scarn/api/app";
import {
  createUuidV7,
  parseUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import { createScarnTreaty } from "tests/treaty";
import { createAppContext } from "@/lib/di";
import { getDb } from "@/lib/db";
import {
  nodeVisits,
  pipelineGraphs,
  pipelineGraphVersions,
  pipelineRuns,
  tasks,
} from "@/lib/db/schema";
import { concurrentTest, unwrapAsync } from "tests/utils";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";

/** A step Task's `pipelineRun.number` on a run that isn't about a work item. */
describe("project Tasks list: pipeline run number without a work item", () => {
  let apiClient: ReturnType<typeof createScarnTreaty>;
  let owner: Awaited<ReturnType<typeof createTestUserAndSession>>;

  beforeAll(async () => {
    apiClient = createScarnTreaty(createApp(createAppContext()));
    owner = await createTestUserAndSession({
      email: `project-tasks-run-number-${crypto.randomUUID()}@example.com`,
    });
  });

  const createProject = async () =>
    parseUuidV7(
      (
        await unwrapAsync(
          apiClient.api.projects.post(
            {
              name: `Project Tasks Run Number ${crypto.randomUUID()}`,
              description: "Project for pipeline run numbers",
              gitUrl: "https://github.com/example/test-project.git",
            },
            { headers: { ...owner.authHeaders } },
          ),
        )
      ).id,
    );

  /** Two runs of a new `name` pipeline with no work item; a step Task on the second. */
  const seedStepTask = async (projectId: UuidV7, name: string) => {
    const db = getDb();
    const pipelineGraphId = createUuidV7();
    const pipelineGraphVersionId = createUuidV7();
    await db.insert(pipelineGraphs).values({
      id: pipelineGraphId,
      projectId,
      key: `run_number_graph_${crypto.randomUUID()}`,
      name,
    });
    await db.insert(pipelineGraphVersions).values({
      id: pipelineGraphVersionId,
      pipelineGraphId,
      version: 1,
      definitionJson: {},
      schemaVersion: 1,
      contentHash: crypto.randomUUID(),
    });
    const runIds = [createUuidV7(), createUuidV7()];
    for (const [index, id] of runIds.entries()) {
      await db.insert(pipelineRuns).values({
        id,
        projectId,
        workItemId: null,
        pipelineGraphId,
        pipelineGraphVersionId,
        status: "active",
        inputJson: {},
        createdAt: new Date(Date.UTC(2026, 4, 1, 10, index)),
      });
    }
    const taskId = createUuidV7();
    await db.insert(tasks).values({
      id: taskId,
      projectId,
      workItemId: null,
      pipelineRunId: runIds[1] as UuidV7,
      kind: "code",
      name: "Lint",
      entrypointJson: { sourceFile: "steps/lint.ts" },
      status: "running",
      schemaVersion: 1,
    });
    await db.insert(nodeVisits).values({
      id: createUuidV7(),
      pipelineRunId: runIds[1] as UuidV7,
      nodeId: "lint",
      nodeKind: "step",
      transitionJson: { kind: "start", index: 0 },
      schemaVersion: 1,
      status: "active",
      inputJson: {},
      taskId,
      createdAt: new Date(Date.UTC(2026, 4, 1, 10, 2)),
    });
    return taskId;
  };

  concurrentTest("numbers the run among its pipeline's runs", async () => {
    const projectId = await createProject();
    const first = await seedStepTask(projectId, "Nightly sweep");
    const second = await seedStepTask(projectId, "Weekly report");

    const page = await unwrapAsync(
      apiClient.api.projects({ projectId }).tasks.get({
        query: {},
        headers: { ...owner.authHeaders },
      }),
    );
    const byId = new Map(page.tasks.map((task) => [task.id, task]));

    expect(byId.get(first)?.pipelineRun).toEqual({
      name: "Nightly sweep",
      number: 2,
    });
    expect(byId.get(second)?.pipelineRun).toEqual({
      name: "Weekly report",
      number: 2,
    });
  });
});
