import { beforeAll, describe, expect } from "bun:test";
import { parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { TimeProvider } from "@/lib/time-provider";
import { serialTest, unwrapAsync } from "tests/utils";
import {
  createProjectSecretsTestUser,
  type ProjectSecretsTestUser,
} from "tests/secrets/secret/integration/project-secret-test-support";
import { createTaskRunEnvironmentFixture } from "./task-run-environment-test-support";

/**
 * Every delivery of a project secret to a worker is recorded, one row per
 * secret, with the claim's user and machine; the secrets list shows each
 * secret's newest delivery as `lastSent`.
 */
describe("task run environment secrets: delivery record", () => {
  let currentTime = new Date("2026-06-10T09:00:00.000Z");
  const timeProvider: TimeProvider = {
    now: () => currentTime,
    nowIso: () => currentTime.toISOString(),
  };
  let owner: ProjectSecretsTestUser;
  const {
    apiClient,
    appContext,
    environmentOf,
    saveSecret,
    claimedTaskUsing,
    newProjectWithClaimedTask,
    secretVar,
    deliveriesOf,
  } = createTaskRunEnvironmentFixture(timeProvider, () => owner);

  const listSecrets = async (projectId: ReturnType<typeof parseUuidV7>) =>
    await unwrapAsync(
      apiClient.api
        .projects({ projectId })
        .secrets.get({ headers: owner.authHeaders }),
    );

  beforeAll(async () => {
    owner = await createProjectSecretsTestUser("env-deliveries-owner");
  });

  serialTest(
    "records one row per delivered secret with the claim's user and machine",
    async () => {
      currentTime = new Date("2026-06-10T09:00:00.000Z");
      const { projectId, taskRunId, claimToken } =
        await newProjectWithClaimedTask({ machineId: "m-deliveries-1" });
      const apiKey = await saveSecret(projectId, "API_KEY");
      const shared = await saveSecret(projectId, "SHARED_NAME");

      await unwrapAsync(
        environmentOf(taskRunId).post(
          { claimToken, secretNames: ["API_KEY", "SHARED_NAME", "NOT_SAVED"] },
          { headers: owner.authHeaders },
        ),
      );

      const expected = {
        projectId,
        taskRunId,
        userId: parseUuidV7(owner.userId),
        machineId: "m-deliveries-1",
        deliveredAt: currentTime,
      };
      const [apiKeyRow, ...extra] = await deliveriesOf(apiKey.id);
      expect(extra).toEqual([]);
      expect(apiKeyRow).toMatchObject({
        ...expected,
        secretId: apiKey.id,
        secretName: "API_KEY",
      });
      expect(await deliveriesOf(shared.id)).toMatchObject([
        { ...expected, secretId: shared.id, secretName: "SHARED_NAME" },
      ]);
    },
  );

  serialTest(
    "lists each secret's newest delivery as lastSent, with the machine's name",
    async () => {
      currentTime = new Date("2026-06-10T10:00:00.000Z");
      const first = await newProjectWithClaimedTask();
      const { projectId } = first;
      const apiKey = await saveSecret(projectId, "API_KEY");
      const unsent = await saveSecret(projectId, "SHARED_NAME");
      await appContext.machineRepo.recordReport(
        {
          userId: parseUuidV7(owner.userId),
          machineId: "m-deliveries-2",
          name: "build-box",
          cliVersion: null,
          providers: null,
        },
        projectId,
      );
      await unwrapAsync(
        environmentOf(first.taskRunId).post(
          { claimToken: first.claimToken, secretNames: ["API_KEY"] },
          { headers: owner.authHeaders },
        ),
      );

      currentTime = new Date("2026-06-10T11:00:00.000Z");
      const second = await claimedTaskUsing(
        projectId,
        { kind: "inline", envJson: [secretVar("API_TOKEN", "API_KEY")] },
        { machineId: "m-deliveries-2" },
      );
      await unwrapAsync(
        environmentOf(second.taskRunId).post(
          { claimToken: second.claimToken, secretNames: ["API_KEY"] },
          { headers: owner.authHeaders },
        ),
      );

      const listed = await listSecrets(projectId);
      expect(
        listed.find((secret) => secret.id === apiKey.id)?.lastSent,
      ).toEqual({
        at: "2026-06-10T11:00:00.000Z",
        userId: parseUuidV7(owner.userId),
        machineId: "m-deliveries-2",
        machineName: "build-box",
      });
      expect(
        listed.find((secret) => secret.id === unsent.id)?.lastSent,
      ).toBeNull();
    },
  );

  serialTest("deleting a secret deletes its deliveries", async () => {
    currentTime = new Date("2026-06-10T12:00:00.000Z");
    const { projectId, taskRunId, claimToken } =
      await newProjectWithClaimedTask();
    const apiKey = await saveSecret(projectId, "API_KEY");
    await unwrapAsync(
      environmentOf(taskRunId).post(
        { claimToken, secretNames: ["API_KEY"] },
        { headers: owner.authHeaders },
      ),
    );
    expect(await deliveriesOf(apiKey.id)).toHaveLength(1);

    await unwrapAsync(
      apiClient.api
        .projects({ projectId })
        .secrets({ secretId: apiKey.id })
        .delete(undefined, { headers: owner.authHeaders }),
    );

    expect(await deliveriesOf(apiKey.id)).toEqual([]);
  });
});
