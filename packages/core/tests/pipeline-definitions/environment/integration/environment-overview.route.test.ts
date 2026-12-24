import { beforeAll, describe, expect } from "bun:test";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { concurrentTest, unwrapAsync } from "tests/utils";
import { seedWorkItem } from "tests/lib/db/seed-task-prerequisites";
import {
  addProjectMember,
  createEnvironmentsTestClient,
  createEnvironmentsTestProject,
  createEnvironmentsTestUser,
  environmentContent,
  putStepUsingEnvironment,
  uniqueEnvironmentName,
  type EnvironmentsTestUser,
} from "./environment-test-support";

describe("GET /projects/:projectId/environment-overview", () => {
  const apiClient = createEnvironmentsTestClient();
  let owner: EnvironmentsTestUser;
  let reader: EnvironmentsTestUser;
  let outsider: EnvironmentsTestUser;
  let projectId: UuidV7;

  const overviewOf = (id: UuidV7) =>
    apiClient.api.projects({ projectId: id })["environment-overview"];

  beforeAll(async () => {
    owner = await createEnvironmentsTestUser("owner");
    reader = await createEnvironmentsTestUser("reader");
    outsider = await createEnvironmentsTestUser("outsider");
    projectId = await createEnvironmentsTestProject(apiClient, owner);
    await addProjectMember(apiClient, projectId, owner, reader, "read");
  });

  concurrentTest(
    "a reader gets each environment with its content, steps and stats",
    async () => {
      const name = uniqueEnvironmentName();
      const content = environmentContent({ description: "Overview env" });
      await unwrapAsync(
        apiClient.api
          .projects({ projectId })
          .environments({ name })
          .put({ content }, { headers: owner.authHeaders }),
      );
      const stepKey = `step-${crypto.randomUUID().slice(0, 8)}`;
      await putStepUsingEnvironment(
        apiClient,
        owner.authHeaders,
        projectId,
        stepKey,
        name,
      );

      const entries = await unwrapAsync(
        overviewOf(projectId).get({ headers: reader.authHeaders }),
      );

      const entry = entries.find((environment) => environment.name === name);
      expect(entry).toMatchObject({
        name,
        latestVersion: 1,
        content: { description: "Overview env" },
        chatDefaults: false,
        stats: { runningNow: 0, runs7d: 0, p50StartMs: null, startSamples: 0 },
      });
      expect(entry?.assignedTo.map((step) => step.stepKey)).toEqual([stepKey]);
    },
  );

  const runToCompletion = async (step: { id: string; version: number }) => {
    const workItemId = await seedWorkItem(projectId);
    const started = await unwrapAsync(
      apiClient.api.tasks.post(
        {
          projectId,
          workItemId,
          stepDefinitionId: parseUuidV7(step.id),
          stepDefinitionVersion: step.version,
          inputJson: null,
        },
        { headers: owner.authHeaders },
      ),
    );
    const taskRunId = started.run?.id;
    if (!taskRunId) {
      throw new Error("Expected the Task to start with a run");
    }
    const claims = await unwrapAsync(
      apiClient.api["task-runs"].claims.post(
        {
          projectId,
          workItemId,
          workerId: `overview-${crypto.randomUUID()}`,
          batchSize: 1,
          leaseDurationSeconds: 30,
        },
        { headers: owner.authHeaders },
      ),
    );
    const claimToken = claims.find(
      (each) => each.task.id === taskRunId,
    )?.claimToken;
    if (!claimToken) {
      throw new Error("Expected to claim the run");
    }
    const runRoutes = apiClient.api["task-runs"]({ taskRunId });
    await unwrapAsync(
      runRoutes["worker-context"].post(
        { claimToken },
        { headers: owner.authHeaders },
      ),
    );
    await unwrapAsync(
      runRoutes["runtime-ready"].put(
        { claimToken, leaseDurationSeconds: 30 },
        { headers: owner.authHeaders },
      ),
    );
    await unwrapAsync(
      runRoutes.completions.post(
        { claimToken, status: "succeeded", resultJson: {}, errorJson: null },
        { headers: owner.authHeaders },
      ),
    );
  };

  concurrentTest(
    "runs that reported ready and then finished count toward start time",
    async () => {
      const name = uniqueEnvironmentName();
      await unwrapAsync(
        apiClient.api
          .projects({ projectId })
          .environments({ name })
          .put(
            { content: environmentContent({ description: "Timed env" }) },
            { headers: owner.authHeaders },
          ),
      );
      const step = await putStepUsingEnvironment(
        apiClient,
        owner.authHeaders,
        projectId,
        `timed-${crypto.randomUUID().slice(0, 8)}`,
        name,
      );
      for (let run = 0; run < 5; run += 1) {
        await runToCompletion(step);
      }

      const entries = await unwrapAsync(
        overviewOf(projectId).get({ headers: owner.authHeaders }),
      );

      const stats = entries.find((entry) => entry.name === name)?.stats;
      expect(stats).toMatchObject({
        runningNow: 0,
        runs7d: 5,
        startSamples: 5,
      });
      expect(stats?.p50StartMs).not.toBeNull();
    },
  );

  concurrentTest("a non-member cannot read the overview", async () => {
    const attempt = await overviewOf(projectId).get({
      headers: outsider.authHeaders,
    });

    expect(attempt.error?.status).toBe(403);
  });
});
