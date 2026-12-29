import { asc, eq } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { EnvironmentRef } from "@scarn/core/pipeline-definitions/environment/contracts/environment-ref";
import { getDb } from "@/lib/db";
import { secretDeliveries, secrets } from "@/lib/db/schema";
import type { TimeProvider } from "@/lib/time-provider";
import { unwrapAsync, unwrapStartedTaskAsync } from "tests/utils";
import { seedWorkItem } from "tests/lib/db/seed-task-prerequisites";
import { createSecretsTestApp } from "tests/secrets/secret/integration/secret-test-support";
import {
  createProjectSecretsTestProject,
  projectSecretValue,
  type ProjectSecretsTestUser,
} from "tests/secrets/secret/integration/project-secret-test-support";
import { buildStepDefinitionPayload } from "./task-run-test-support";

/**
 * Helpers for the task run environment route: save project secrets, start
 * and claim a Task whose step references them, and read `lastUsedAt`. Every
 * call acts as `owner()`, an admin of the projects it creates.
 */
export const createTaskRunEnvironmentFixture = (
  timeProvider: TimeProvider,
  owner: () => ProjectSecretsTestUser,
) => {
  const { apiClient, appContext } = createSecretsTestApp(timeProvider);

  const environmentOf = (taskRunId: UuidV7) =>
    apiClient.api["task-runs"]({ taskRunId }).environment;

  const saveSecret = async (
    projectId: UuidV7,
    name: string,
    { sendToWorkers = true }: { sendToWorkers?: boolean } = {},
  ) => {
    const value = projectSecretValue();
    const secret = await unwrapAsync(
      apiClient.api
        .projects({ projectId })
        .secrets.post(
          { name, value, sendToWorkers },
          { headers: owner().authHeaders },
        ),
    );
    return { id: parseUuidV7(secret.id), value };
  };

  const secretVar = (name: string, secretName: string) => ({
    name,
    source: "secret" as const,
    secretName,
    applies: "agent" as const,
  });

  const inlineEnvironment: EnvironmentRef = {
    kind: "inline",
    envJson: [
      secretVar("API_TOKEN", "API_KEY"),
      secretVar("NOT_SAVED", "NOT_SAVED"),
      secretVar("SHARED_NAME", "SHARED_NAME"),
    ],
  };

  const startTask = async (
    projectId: UuidV7,
    environment: EnvironmentRef = inlineEnvironment,
  ) => {
    const stepDefinition = await unwrapAsync(
      apiClient.api["step-definitions"].post(
        {
          ...buildStepDefinitionPayload(
            projectId,
            `env_step_${crypto.randomUUID()}`,
          ),
          environment,
        },
        { headers: owner().authHeaders },
      ),
    );
    const { run } = await unwrapStartedTaskAsync(
      apiClient.api.tasks.post(
        {
          projectId,
          workItemId: await seedWorkItem(projectId),
          stepDefinitionId: stepDefinition.id,
          stepDefinitionVersion: 1,
          inputJson: {},
          executionTimeoutSeconds: 600,
        },
        { headers: owner().authHeaders },
      ),
    );
    return parseUuidV7(run.id);
  };

  const claimTask = async (
    projectId: UuidV7,
    { machineId }: { machineId?: string } = {},
  ) => {
    const claims = await unwrapAsync(
      apiClient.api["task-runs"].claims.post(
        {
          projectId,
          workerId: "env-worker",
          batchSize: 1,
          leaseDurationSeconds: 30,
          ...(machineId === undefined ? {} : { machineId }),
        },
        { headers: owner().authHeaders },
      ),
    );
    const claim = claims[0];
    if (!claim) {
      throw new Error("Expected a claim");
    }
    return {
      taskRunId: parseUuidV7(claim.task.id),
      claimToken: claim.claimToken,
    };
  };

  const newProjectWithClaimedTask = async (
    claim: { machineId?: string } = {},
  ) => {
    const projectId = await createProjectSecretsTestProject(apiClient, owner());
    await startTask(projectId);
    return { projectId, ...(await claimTask(projectId, claim)) };
  };

  const claimedTaskUsing = async (
    projectId: UuidV7,
    environment: EnvironmentRef,
    claim: { machineId?: string } = {},
  ) => {
    await startTask(projectId, environment);
    return await claimTask(projectId, claim);
  };

  const publishEnvironment = async (
    projectId: UuidV7,
    name: string,
    vars: ReturnType<typeof secretVar>[],
  ) =>
    await unwrapAsync(
      apiClient.api
        .projects({ projectId })
        .environments({ name })
        .put(
          { content: { runtime: { kind: "devcontainer" }, vars } },
          { headers: owner().authHeaders },
        ),
    );

  const buildWorkerContext = async (taskRunId: UuidV7, claimToken: string) =>
    await unwrapAsync(
      apiClient.api["task-runs"]({ taskRunId })["worker-context"].post(
        { claimToken },
        { headers: owner().authHeaders },
      ),
    );

  const lastUsedAtOf = async (secretId: UuidV7) => {
    const [row] = await getDb()
      .select({ lastUsedAt: secrets.lastUsedAt })
      .from(secrets)
      .where(eq(secrets.id, secretId));
    return row?.lastUsedAt ?? null;
  };

  const deliveriesOf = async (secretId: UuidV7) =>
    await getDb()
      .select()
      .from(secretDeliveries)
      .where(eq(secretDeliveries.secretId, secretId))
      .orderBy(asc(secretDeliveries.deliveredAt));

  return {
    apiClient,
    appContext,
    environmentOf,
    saveSecret,
    secretVar,
    startTask,
    claimTask,
    newProjectWithClaimedTask,
    claimedTaskUsing,
    publishEnvironment,
    buildWorkerContext,
    lastUsedAtOf,
    deliveriesOf,
  };
};
