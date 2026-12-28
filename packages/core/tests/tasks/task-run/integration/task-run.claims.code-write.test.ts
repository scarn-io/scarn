import { describe, expect } from "bun:test";
import { createAppContext } from "@/lib/di";
import type { UserAuthorizationService } from "@/access/authorization/application/user-authorization-service";
import { pipelineTerminalTaskRunHandlers } from "@/pipeline-executions/pipeline-run/application/task-and-advance";
import { ProjectMembership } from "@/projects/project/domain/project-membership";
import { claimTaskRuns } from "@/tasks/task-run/application/claim-task-runs";
import { createTask } from "@/tasks/task/application/create-task";
import { concurrentTest, fixedTimeProvider } from "tests/utils";
import {
  createRunnerHarness,
  type RunnerHarness,
} from "tests/pipeline-definitions/automation/integration/automation-runner-test-support";

const NOW = new Date("2026-11-02T09:00:00.000Z");
const appContext = createAppContext({ timeProvider: fixedTimeProvider(NOW) });

/**
 * A worker owner holding `executions:write` but not `code:write`. No built-in
 * role is like that, so the grant is faked: a `read` membership returned for
 * any permission.
 */
const withoutCodeWrite = (h: RunnerHarness): UserAuthorizationService => {
  const grant = {
    orgId: h.projectId,
    membership: ProjectMembership.create({
      projectId: h.projectId,
      userId: h.ownerId,
      role: "read",
    }),
    isPublicNonMemberGrant: false,
  };
  return {
    actorId: h.ownerId,
    hasProjectPermission: () => Promise.resolve(false),
    requireProjectPermission: () => Promise.resolve(grant),
    requirePermissionOnProject: () => grant,
    requireProjectMember: () => Promise.resolve(grant.membership),
  };
};

const ownerAuthz = (h: RunnerHarness) =>
  appContext.createUserAuthorizationService(h.ownerId);

const startTask = async (h: RunnerHarness, repoWrite: boolean) =>
  (
    await createTask(
      {
        projectId: h.projectId,
        workItemId: await h.createItem(),
        prompt: repoWrite ? "Fix it" : "Look around",
        repoWrite,
      },
      { ...appContext, userAuthz: ownerAuthz(h) },
    )
  ).task.id;

const claim = async (
  h: RunnerHarness,
  userAuthz: UserAuthorizationService,
  workerId: string,
) =>
  (
    await claimTaskRuns(
      { projectId: h.projectId, workerId, batchSize: 10 },
      {
        userAuthz,
        taskRunRepo: appContext.taskRunRepo,
        taskRepo: appContext.taskRepo,
        timeProvider: appContext.timeProvider,
        terminalTaskHandlers: pipelineTerminalTaskRunHandlers(appContext),
        logFeedConnection: null,
      },
    )
  ).map((claimed) => claimed.task.taskId);

describe("claiming a Task that writes to the repo needs code:write", () => {
  concurrentTest(
    "a claimer without code:write skips the granted run and claims the next one; a claimer with it takes it",
    async () => {
      const h = await createRunnerHarness("cw-claim");
      const granted = await startTask(h, true);
      const plain = await startTask(h, false);

      expect(await claim(h, withoutCodeWrite(h), "worker-read")).toEqual([
        plain,
      ]);
      expect(await claim(h, withoutCodeWrite(h), "worker-read")).toEqual([]);

      expect(await claim(h, ownerAuthz(h), "worker-owner")).toEqual([
        granted,
      ]);
    },
  );

  concurrentTest(
    "claimBatch skips repo-granted runs unless told the claimer may write code",
    async () => {
      const h = await createRunnerHarness("cw-claim-batch");
      const granted = await startTask(h, true);
      const claimBatch = (mayWriteCode?: boolean) =>
        appContext.taskRunRepo.claimBatch(
          h.projectId,
          10,
          NOW,
          "worker-batch",
          h.ownerId,
          30,
          undefined,
          undefined,
          undefined,
          mayWriteCode,
        );

      expect(await claimBatch()).toEqual([]);
      expect(await claimBatch(false)).toEqual([]);
      expect((await claimBatch(true)).map((run) => run.taskId)).toEqual([
        granted,
      ]);
    },
  );
});
