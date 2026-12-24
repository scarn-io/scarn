import { beforeAll, describe, expect } from "bun:test";
import { createApp } from "@scarn/api/app";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { eq } from "drizzle-orm";
import { createScarnTreaty } from "tests/treaty";
import { createAppContext } from "@/lib/di";
import { getDb } from "@/lib/db";
import { taskRuns } from "@/lib/db/schema";
import type { TimeProvider } from "@/lib/time-provider";
import { serialTest, unwrapAsync, unwrapStartedTaskAsync } from "tests/utils";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";
import { seedWorkItem } from "tests/lib/db/seed-task-prerequisites";
import { buildStepDefinitionPayload } from "./task-run-test-support";

describe("task run runtime ready", () => {
  let currentTime = new Date("2026-05-01T12:00:00.000Z");
  const timeProvider: TimeProvider = {
    now: () => currentTime,
    nowIso: () => currentTime.toISOString(),
  };
  const appContext = createAppContext({ timeProvider });
  const apiClient = createScarnTreaty(createApp(appContext));
  let projectId: UuidV7;
  let ownerId: UuidV7;
  let authHeaders: { authorization: string };
  let stepDefinitionId: UuidV7;

  beforeAll(async () => {
    const owner = await createTestUserAndSession({
      email: `task-runtime-ready-${crypto.randomUUID()}@example.com`,
    });
    authHeaders = owner.authHeaders;
    ownerId = parseUuidV7(owner.userId);
    const project = await unwrapAsync(
      apiClient.api.projects.post(
        {
          name: "Runtime Ready Project",
          description: "Project for runtime ready tests",
          gitUrl: "https://github.com/example/test-project.git",
        },
        { headers: { ...authHeaders } },
      ),
    );
    projectId = parseUuidV7(project.id);
    const stepDefinition = await unwrapAsync(
      apiClient.api["step-definitions"].post(
        buildStepDefinitionPayload(
          projectId,
          `runtime_ready_${crypto.randomUUID()}`,
        ),
        { headers: { ...authHeaders } },
      ),
    );
    stepDefinitionId = stepDefinition.id;
  });

  const startClaimedRun = async () => {
    const { run } = await unwrapStartedTaskAsync(
      apiClient.api.tasks.post(
        {
          projectId,
          workItemId: await seedWorkItem(projectId),
          stepDefinitionId,
          stepDefinitionVersion: 1,
          inputJson: { ticketId: "ticket-runtime-ready" },
          executionTimeoutSeconds: 600,
        },
        { headers: { ...authHeaders } },
      ),
    );
    const claims = await unwrapAsync(
      apiClient.api["task-runs"].claims.post(
        {
          projectId,
          workerId: "worker-runtime-ready",
          batchSize: 1,
          leaseDurationSeconds: 30,
        },
        { headers: { ...authHeaders } },
      ),
    );
    const claimToken = claims[0]?.claimToken;
    if (!claimToken || claims[0]?.task.id !== run.id) {
      throw new Error("Expected to claim the new run");
    }
    return { taskRunId: parseUuidV7(run.id), claimToken };
  };

  const markReady = (taskRunId: UuidV7, claimToken: string) =>
    apiClient.api["task-runs"]({ taskRunId })["runtime-ready"].put(
      { claimToken, leaseDurationSeconds: 30 },
      { headers: { ...authHeaders } },
    );

  const runtimeReadyAtOf = async (taskRunId: UuidV7) => {
    const [row] = await getDb()
      .select({ runtimeReadyAt: taskRuns.runtimeReadyAt })
      .from(taskRuns)
      .where(eq(taskRuns.id, taskRunId));
    return row?.runtimeReadyAt?.toISOString() ?? null;
  };

  serialTest("sets runtimeReadyAt once and ignores a second call", async () => {
    currentTime = new Date("2026-05-01T12:00:00.000Z");
    const { taskRunId, claimToken } = await startClaimedRun();
    expect(await runtimeReadyAtOf(taskRunId)).toBeNull();

    currentTime = new Date("2026-05-01T12:00:07.000Z");
    const first = await unwrapAsync(markReady(taskRunId, claimToken));
    expect(first.runtimeReadyAt).toBe("2026-05-01T12:00:07.000Z");
    expect(first.claimedAt).toBe("2026-05-01T12:00:00.000Z");
    expect(first.runtimeStartMs).toBe(7_000);

    currentTime = new Date("2026-05-01T12:00:12.000Z");
    const second = await unwrapAsync(markReady(taskRunId, claimToken));
    expect(second.runtimeReadyAt).toBe("2026-05-01T12:00:07.000Z");
    expect(second.runtimeStartMs).toBe(7_000);
    expect(await runtimeReadyAtOf(taskRunId)).toBe("2026-05-01T12:00:07.000Z");

    const fetched = await unwrapAsync(
      apiClient.api["task-runs"]({ taskRunId }).get({
        headers: { ...authHeaders },
      }),
    );
    expect(fetched.runtimeReadyAt).toBe("2026-05-01T12:00:07.000Z");
    expect(fetched.runtimeStartMs).toBe(7_000);
  });

  serialTest("keeps the start time after the run completes", async () => {
    currentTime = new Date("2026-05-01T12:30:00.000Z");
    const { taskRunId, claimToken } = await startClaimedRun();
    currentTime = new Date("2026-05-01T12:30:04.500Z");
    await unwrapAsync(markReady(taskRunId, claimToken));

    currentTime = new Date("2026-05-01T12:30:20.000Z");
    await unwrapAsync(
      apiClient.api["task-runs"]({ taskRunId }).completions.post(
        { claimToken, status: "succeeded", resultJson: {}, errorJson: null },
        { headers: { ...authHeaders } },
      ),
    );

    const completed = await unwrapAsync(
      apiClient.api["task-runs"]({ taskRunId }).get({
        headers: { ...authHeaders },
      }),
    );
    expect(completed.status).toBe("succeeded");
    expect(completed.claimedAt).toBeNull();
    expect(completed.runtimeReadyAt).toBe("2026-05-01T12:30:04.500Z");
    expect(completed.runtimeStartMs).toBe(4_500);
  });

  serialTest("a re-claim resets runtimeReadyAt", async () => {
    currentTime = new Date("2026-05-01T13:00:00.000Z");
    const { taskRunId, claimToken } = await startClaimedRun();
    currentTime = new Date("2026-05-01T13:00:05.000Z");
    await unwrapAsync(markReady(taskRunId, claimToken));

    const reclaimedAt = new Date("2026-05-01T13:01:00.000Z");
    const newToken = `claim-${crypto.randomUUID()}`;
    const reclaimed = await appContext.taskRunRepo.claim(taskRunId, {
      workerId: "worker-runtime-ready-2",
      claimedByUserId: ownerId,
      claimToken: newToken,
      claimedAt: reclaimedAt,
      startedAt: reclaimedAt,
      leaseExpiresAt: new Date(reclaimedAt.getTime() + 30_000),
    });
    expect(reclaimed?.runtimeReadyAt).toBeNull();
    expect(reclaimed?.runtimeStartMs).toBeNull();
    expect(await runtimeReadyAtOf(taskRunId)).toBeNull();

    currentTime = new Date("2026-05-01T13:01:09.000Z");
    const marked = await unwrapAsync(markReady(taskRunId, newToken));
    expect(marked.runtimeReadyAt).toBe("2026-05-01T13:01:09.000Z");
    expect(marked.runtimeStartMs).toBe(9_000);
  });

  serialTest("a batch claim resets runtimeReadyAt", async () => {
    currentTime = new Date("2026-05-01T14:00:00.000Z");
    const { run } = await unwrapStartedTaskAsync(
      apiClient.api.tasks.post(
        {
          projectId,
          workItemId: await seedWorkItem(projectId),
          stepDefinitionId,
          stepDefinitionVersion: 1,
          inputJson: { ticketId: "ticket-runtime-ready-batch" },
        },
        { headers: { ...authHeaders } },
      ),
    );
    const taskRunId = parseUuidV7(run.id);
    await getDb()
      .update(taskRuns)
      .set({
        runtimeReadyAt: new Date("2026-05-01T13:59:00.000Z"),
        runtimeStartMs: 3_000,
      })
      .where(eq(taskRuns.id, taskRunId));

    const claims = await unwrapAsync(
      apiClient.api["task-runs"].claims.post(
        {
          projectId,
          workerId: "worker-runtime-ready-batch",
          batchSize: 1,
          leaseDurationSeconds: 30,
        },
        { headers: { ...authHeaders } },
      ),
    );
    expect(claims[0]?.task.id).toBe(taskRunId);
    expect(await runtimeReadyAtOf(taskRunId)).toBeNull();
    expect(claims[0]?.task.runtimeStartMs).toBeNull();
  });

  serialTest("returns 409 when the claim isn't held", async () => {
    currentTime = new Date("2026-05-01T15:00:00.000Z");
    const { taskRunId, claimToken } = await startClaimedRun();

    const wrongToken = await markReady(taskRunId, "not-the-claim-token");
    expect(wrongToken.error?.status).toBe(409);
    expect(wrongToken.error?.value).toMatchObject({
      code: "TASK_OWNERSHIP_CONFLICT",
    });

    currentTime = new Date("2026-05-01T15:00:31.000Z");
    const lapsed = await markReady(taskRunId, claimToken);
    expect(lapsed.error?.status).toBe(409);
    expect(lapsed.error?.value).toMatchObject({
      code: "TASK_OWNERSHIP_CONFLICT",
    });
    expect(await runtimeReadyAtOf(taskRunId)).toBeNull();
  });
});
