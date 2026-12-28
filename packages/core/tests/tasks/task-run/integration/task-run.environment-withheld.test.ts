import { beforeAll, describe, expect } from "bun:test";
import {
  createUuidV7,
  parseUuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import type { TimeProvider } from "@/lib/time-provider";
import { resolveTaskRunEnvironmentSecrets } from "@/tasks/task-run/application/resolve-task-run-environment-secrets";
import { serialTest, unwrapAsync } from "tests/utils";
import {
  addProjectMember,
  createProjectSecretsTestProject,
  createProjectSecretsTestUser,
  type ProjectSecretsTestUser,
} from "tests/secrets/secret/integration/project-secret-test-support";
import { createTaskRunEnvironmentFixture } from "./task-run-environment-test-support";

/**
 * The environment route delivers a referenced project secret only when it's
 * marked to send to workers and the claiming user holds `secret-values:read`;
 * otherwise it's withheld, the request still succeeds, and it isn't marked
 * used.
 */
describe("task run environment secrets: sendable and permitted only", () => {
  let currentTime = new Date("2026-05-03T12:00:00.000Z");
  const timeProvider: TimeProvider = {
    now: () => currentTime,
    nowIso: () => currentTime.toISOString(),
  };
  let owner: ProjectSecretsTestUser;
  let reviewer: ProjectSecretsTestUser;
  const {
    apiClient,
    appContext,
    environmentOf,
    saveSecret,
    startTask,
    newProjectWithClaimedTask,
    lastUsedAtOf,
    deliveriesOf,
  } = createTaskRunEnvironmentFixture(timeProvider, () => owner);

  beforeAll(async () => {
    owner = await createProjectSecretsTestUser("env-send-owner");
    reviewer = await createProjectSecretsTestUser("env-send-reviewer");
  });

  serialTest(
    "delivers a sendable secret to a caller with secret-values:read",
    async () => {
      currentTime = new Date("2026-05-03T12:00:00.000Z");
      const { projectId, taskRunId, claimToken } =
        await newProjectWithClaimedTask();
      const secret = await saveSecret(projectId, "API_KEY");

      const environment = await unwrapAsync(
        environmentOf(taskRunId).post(
          { claimToken, secretNames: ["API_KEY"] },
          { headers: owner.authHeaders },
        ),
      );

      expect(environment).toEqual({
        secrets: { API_KEY: { value: secret.value, expiresAt: null } },
        missing: [],
        withheld: [],
      });
    },
  );

  serialTest(
    "withholds an unmarked secret as not_sendable and doesn't mark it used",
    async () => {
      currentTime = new Date("2026-05-03T13:00:00.000Z");
      const { projectId, taskRunId, claimToken } =
        await newProjectWithClaimedTask();
      const secret = await saveSecret(projectId, "API_KEY", {
        sendToWorkers: false,
      });

      const environment = await unwrapAsync(
        environmentOf(taskRunId).post(
          { claimToken, secretNames: ["API_KEY"] },
          { headers: owner.authHeaders },
        ),
      );

      expect(environment).toEqual({
        secrets: {},
        missing: [],
        withheld: [{ name: "API_KEY", reason: "not_sendable" }],
      });
      expect(await lastUsedAtOf(secret.id)).toBeNull();
    },
  );

  serialTest(
    "returns delivered, missing and withheld names together, marking only the delivered used",
    async () => {
      currentTime = new Date("2026-05-03T14:00:00.000Z");
      const { projectId, taskRunId, claimToken } =
        await newProjectWithClaimedTask();
      const sendable = await saveSecret(projectId, "API_KEY");
      const unmarked = await saveSecret(projectId, "SHARED_NAME", {
        sendToWorkers: false,
      });

      const environment = await unwrapAsync(
        environmentOf(taskRunId).post(
          { claimToken, secretNames: ["SHARED_NAME", "NOT_SAVED", "API_KEY"] },
          { headers: owner.authHeaders },
        ),
      );

      expect(environment).toEqual({
        secrets: { API_KEY: { value: sendable.value, expiresAt: null } },
        missing: ["NOT_SAVED"],
        withheld: [{ name: "SHARED_NAME", reason: "not_sendable" }],
      });
      expect((await lastUsedAtOf(sendable.id))?.toISOString()).toBe(
        "2026-05-03T14:00:00.000Z",
      );
      expect(await lastUsedAtOf(unmarked.id)).toBeNull();
    },
  );

  /**
   * No built-in role holds `executions:write` without `secret-values:read`,
   * so the route's `executions:write` gate stops a `read` member first. The
   * use case runs here with the `read` member's real authorization, only
   * that gate passed, to show `secret-values:read` is checked on its own.
   */
  serialTest(
    "withholds every secret as permission, sendable or not, from a caller without secret-values:read",
    async () => {
      currentTime = new Date("2026-05-03T15:00:00.000Z");
      const projectId = await createProjectSecretsTestProject(apiClient, owner);
      await addProjectMember(apiClient, projectId, owner, reviewer, "read");
      const sendable = await saveSecret(projectId, "API_KEY");
      await saveSecret(projectId, "SHARED_NAME", { sendToWorkers: false });
      const taskRunId = await startTask(projectId);
      const claimToken = `claim-${createUuidV7()}`;
      const claimed = await appContext.taskRunRepo.claim(taskRunId, {
        workerId: "read-worker",
        claimedByUserId: parseUuidV7(reviewer.userId),
        claimToken,
        claimedAt: currentTime,
        startedAt: currentTime,
        leaseExpiresAt: new Date(currentTime.getTime() + 30_000),
      });
      expect(claimed).not.toBeNull();
      const readerAuthz = appContext.createUserAuthorizationService(
        parseUuidV7(reviewer.userId),
      );

      const result = await resolveTaskRunEnvironmentSecrets(
        taskRunId,
        {
          claimToken,
          secretNames: ["API_KEY", "NOT_SAVED", "SHARED_NAME"],
        },
        {
          userAuthz: {
            actorId: readerAuthz.actorId,
            requireProjectPermission: (input) => {
              expect(input.permission).toBe("executions:write");
              return Promise.resolve({
                orgId: createUuidV7(),
                membership: null,
                isPublicNonMemberGrant: false,
              });
            },
            hasProjectPermission: (input) =>
              readerAuthz.hasProjectPermission(input),
            requirePermissionOnProject: (...args) =>
              readerAuthz.requirePermissionOnProject(...args),
            requireProjectMember: (...args) =>
              readerAuthz.requireProjectMember(...args),
          },
          taskRunRepo: appContext.taskRunRepo,
          taskExecutionConfigRepo: appContext.taskExecutionConfigRepo,
          environmentRepo: appContext.environmentRepo,
          secretRepo: appContext.secretRepo,
          secretDeliveryRepo: appContext.secretDeliveryRepo,
          secretCipher: appContext.secretCipher,
          timeProvider,
        },
      );

      expect(result.ok && result.value).toEqual({
        secrets: {},
        missing: ["NOT_SAVED"],
        withheld: [
          { name: "API_KEY", reason: "permission" },
          { name: "SHARED_NAME", reason: "not_sendable" },
        ],
      });
      expect(await lastUsedAtOf(sendable.id)).toBeNull();
      expect(await deliveriesOf(sendable.id)).toEqual([]);
    },
  );
});
