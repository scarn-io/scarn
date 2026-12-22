import { beforeAll, describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import { createApp } from "@scarn/api/app";
import {
  createUuidV7,
  parseUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import { createScarnTreaty } from "tests/treaty";
import { createAppContext } from "@/lib/di";
import { getDb } from "@/lib/db";
import { taskRuns } from "@/lib/db/schema";
import { DrizzleTaskRunRepo } from "@/tasks/task-run/infra/drizzle-task-run-repo";
import { concurrentTest, fixedTimeProvider, unwrapAsync } from "tests/utils";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";
import {
  CODE_STEP_NOW as NOW,
  importGrants,
  importItem as item,
  keyPrefix as prefix,
  startClaimedScheduledRun,
} from "./task-run-code-step-test-support";

/**
 * `TaskRunRepo.loadWorkItemAccess`, the one read a run's work-item calls are
 * checked against, and the claim checks made on it.
 */
describe("DrizzleTaskRunRepo loadWorkItemAccess", () => {
  const appContext = createAppContext({ timeProvider: fixedTimeProvider(NOW) });
  const apiClient = createScarnTreaty(createApp(appContext));
  const repo = new DrizzleTaskRunRepo(fixedTimeProvider(NOW));
  let projectId: UuidV7 | undefined;
  let ownerUserId: UuidV7 | undefined;

  beforeAll(async () => {
    const owner = await createTestUserAndSession({
      email: `task-run-work-item-access-${crypto.randomUUID()}@example.com`,
    });
    ownerUserId = parseUuidV7(owner.userId);
    const project = await unwrapAsync(
      apiClient.api.projects.post(
        {
          name: "Task Run Work Item Access Project",
          description: "Project for the lean work-item access read",
          gitUrl: "https://github.com/example/test-project.git",
        },
        { headers: { ...owner.authHeaders } },
      ),
    );
    projectId = parseUuidV7(project.id);
  });

  const startClaimedRun = async (kind: "code" | "agent" = "code") => {
    if (!projectId || !ownerUserId) {
      throw new Error("Expected setup to complete");
    }
    const grants = importGrants(prefix());
    const claim = await startClaimedScheduledRun(appContext, {
      projectId,
      claimedByUserId: ownerUserId,
      grants,
      kind,
    });
    return { ...claim, projectId, ownerUserId, grants };
  };

  const lapseLease = async (runId: string) => {
    await getDb()
      .update(taskRuns)
      .set({ leaseExpiresAt: new Date(NOW.getTime() - 1_000) })
      .where(eq(taskRuns.id, runId));
  };

  concurrentTest(
    "returns only the run's claim and its Task's kind, grants and work item",
    async () => {
      const claim = await startClaimedRun();

      const access = await repo.loadWorkItemAccess(parseUuidV7(claim.task.id));

      expect(access?.run).toEqual({
        id: parseUuidV7(claim.task.id),
        projectId: claim.projectId,
        status: "running",
        claimToken: claim.claimToken,
        claimedByUserId: claim.ownerUserId,
        leaseExpiresAt: new Date(NOW.getTime() + 60_000),
      });
      expect(Object.keys(access?.task ?? {}).sort()).toEqual(
        [
          "conversationId",
          "grants",
          "id",
          "kind",
          "pipelineRunId",
          "projectId",
          "workItemId",
        ].sort(),
      );
      expect(access?.task).toMatchObject({
        id: claim.taskId,
        projectId: claim.projectId,
        workItemId: null,
        conversationId: null,
        kind: "code",
      });
      for (const grant of claim.grants) {
        expect(access?.task.grants).toContainEqual(grant);
      }
    },
  );

  concurrentTest(
    "applies the liveness clocks to a running run whose lease lapsed",
    async () => {
      const claim = await startClaimedRun();
      await lapseLease(claim.task.id);

      const access = await repo.loadWorkItemAccess(parseUuidV7(claim.task.id));

      expect(access?.run.status).toBe("abandoned");
    },
  );

  concurrentTest("returns null for an unknown run", async () => {
    expect(await repo.loadWorkItemAccess(createUuidV7())).toBeNull();
  });

  concurrentTest("a wrong claim token is refused", async () => {
    const claim = await startClaimedRun();
    const p = prefix();

    const response = await apiClient.api["task-runs"]({
      taskRunId: claim.task.id,
    })["work-item-upserts"].post({
      claimToken: "not-the-claim",
      items: [item(`${p}1`, "2026-10-01T00:00:00.000Z")],
    });

    expect(response.error?.status).toBe(409);
  });

  concurrentTest("a lapsed claim is refused", async () => {
    const claim = await startClaimedRun();
    await lapseLease(claim.task.id);
    const p = prefix();

    const response = await apiClient.api["task-runs"]({
      taskRunId: claim.task.id,
    })["work-item-source-cursor"].post({
      claimToken: claim.claimToken,
      platform: "custom",
      keyPrefix: p,
    });

    expect(response.error?.status).toBe(409);
  });
});
