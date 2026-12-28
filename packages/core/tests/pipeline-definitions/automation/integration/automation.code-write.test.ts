import { describe, expect } from "bun:test";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { createAppContext } from "@/lib/di";
import { CoreError } from "@/lib/errors";
import type { UserAuthorizationService } from "@/access/authorization/application/user-authorization-service";
import { enableAutomation } from "@/pipeline-definitions/automation/application/manage-automations";
import { fireSchedule } from "@/pipeline-definitions/automation/application/fire-schedule";
import { createPipelineRun } from "@/pipeline-executions/pipeline-run/application/create-pipeline-run";
import { ProjectMembership } from "@/projects/project/domain/project-membership";
import { createTask } from "@/tasks/task/application/create-task";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";
import { concurrentTest, fixedTimeProvider, unwrapAsync } from "tests/utils";
import {
  createRunnerHarness,
  projectAutomation,
  uniqueKey,
  type RunnerHarness,
  type Step,
} from "./automation-runner-test-support";

const NOW = new Date("2026-11-02T09:00:00.000Z");
const appContext = createAppContext({ timeProvider: fixedTimeProvider(NOW) });

/**
 * A person holding `executions:write` but not `code:write`. No built-in role
 * is like that (every role with `executions:write` has `code:write`), so the
 * grant is faked: a `read` membership returned for any permission.
 */
const withoutCodeWrite = (
  h: RunnerHarness,
): UserAuthorizationService => {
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

const expectCodeWriteRequired = (error: Error | CoreError | undefined) => {
  expect(error).toBeInstanceOf(CoreError);
  expect(error).toMatchObject({ code: "CODE_WRITE_REQUIRED", status: 403 });
};

const catchError = async (run: () => Promise<object>): Promise<Error> => {
  try {
    await run();
  } catch (error) {
    if (error instanceof Error) return error;
    throw error;
  }
  throw new Error("Expected it to throw");
};

/** A second admin of `h`'s project, named `@<username>`. */
const addAdmin = async (h: RunnerHarness) => {
  const username = `enabler-${crypto.randomUUID().slice(0, 8)}`;
  const member = await createTestUserAndSession({
    email: `${username}@example.com`,
    username,
  });
  const userId = parseUuidV7(member.userId);
  const setRole = async (role: "read" | "admin") =>
    await unwrapAsync(
      h.apiClient.api
        .projects({ projectId: h.projectId })
        .members({ userId })
        .role.put({ role }, { headers: h.headers }),
    );
  await setRole("admin");
  return { userId, username, headers: member.authHeaders, setRole };
};

const startTask = async (
  h: RunnerHarness,
  userAuthz: UserAuthorizationService,
  source:
    | { stepDefinitionId: UuidV7; stepDefinitionVersion: number }
    | { prompt: string; repoWrite?: boolean },
) =>
  await createTask(
    { projectId: h.projectId, workItemId: await h.createItem(), ...source },
    { ...appContext, userAuthz },
  );

const fromStep = (step: Step) => ({
  stepDefinitionId: step.id,
  stepDefinitionVersion: step.version,
});

describe("starting a Task needs code:write when it writes to the repo", () => {
  concurrentTest("a readWrite step is refused without code:write", async () => {
    const h = await createRunnerHarness("cw-task-rw");
    const step = await h.createStep("writer", { repoMode: "readWrite" });
    expectCodeWriteRequired(
      await catchError(() => startTask(h, withoutCodeWrite(h), fromStep(step))),
    );
  });

  concurrentTest("a readOnly step is allowed without code:write", async () => {
    const h = await createRunnerHarness("cw-task-ro");
    const step = await h.createStep("reader");
    const created = await startTask(h, withoutCodeWrite(h), fromStep(step));
    expect(created.task.id).toBeDefined();
  });

  concurrentTest(
    "a prompt Task with repoWrite is refused without code:write; without it, allowed",
    async () => {
      const h = await createRunnerHarness("cw-task-prompt");
      expectCodeWriteRequired(
        await catchError(() =>
          startTask(h, withoutCodeWrite(h), {
            prompt: "Fix it",
            repoWrite: true,
          }),
        ),
      );
      const created = await startTask(h, withoutCodeWrite(h), {
        prompt: "Look around",
      });
      expect(created.task.id).toBeDefined();
    },
  );
});

describe("starting a pipeline run needs code:write when a step writes to the repo", () => {
  const start = async (h: RunnerHarness, step: Step) => {
    const pipeline = await h.createPipeline(step);
    return await createPipelineRun(
      {
        projectId: h.projectId,
        pipeline: parseUuidV7(pipeline.id),
        workItemId: null,
        input: {},
        startedBy: "actor",
      },
      { ...appContext, userAuthz: withoutCodeWrite(h) },
    );
  };

  concurrentTest("refused when a node is readWrite", async () => {
    const h = await createRunnerHarness("cw-run-rw");
    const started = await start(
      h,
      await h.createStep("writer", { repoMode: "readWrite" }),
    );
    if (started.ok) throw new Error("Expected the start to be refused");
    expectCodeWriteRequired(started.error);
  });

  concurrentTest("allowed when every node is readOnly", async () => {
    const h = await createRunnerHarness("cw-run-ro");
    const started = await start(h, await h.createStep("reader"));
    expect(started.ok).toBe(true);
  });
});

/** A disabled project automation with one `poll` schedule rule on `next`. */
const publishSchedule = async (h: RunnerHarness, next: object) => {
  const key = uniqueKey("cw-poller");
  await h.publish(
    projectAutomation(key, [
      {
        key: "poll",
        event: "schedule",
        cron: "*/15 * * * *",
        timezone: "Europe/London",
        next,
      },
    ]),
  );
  return key;
};

const enableAs = async (h: RunnerHarness, key: string, userId: UuidV7) =>
  await getDb().transaction(async (tx) => {
    const locked = await appContext.automationRepo.lockByKey(
      h.projectId,
      key,
      tx,
    );
    if (!locked) throw new Error(`No automation ${key}`);
    return await enableAutomation(locked, userId, appContext, tx);
  });

const fire = async (h: RunnerHarness, key: string) => {
  const automation = await appContext.automationRepo.findByKey(
    h.projectId,
    key,
  );
  if (!automation) throw new Error(`No automation ${key}`);
  const [schedule] =
    await appContext.automationScheduleRepo.listLiveByAutomationId(
      automation.id,
    );
  if (!schedule) throw new Error("Expected the schedule");
  const latestVersion = await appContext.automationRepo.loadLatestActiveVersion(
    automation.id,
  );
  return await getDb().transaction(
    async (tx) =>
      await fireSchedule(
        {
          schedule,
          automation: { automation, latestVersion },
          scheduledFor: NOW,
          startedByUserId: null,
        },
        appContext,
        tx,
      ),
  );
};

describe("automations need their enabler to hold code:write", () => {
  concurrentTest(
    "enabling one with a readWrite step is refused without code:write",
    async () => {
      const h = await createRunnerHarness("cw-enable-rw");
      const member = await addAdmin(h);
      await member.setRole("read");
      const writer = await h.createStep("writer", { repoMode: "readWrite" });
      const key = await publishSchedule(h, {
        routes: [{ kind: "step", to: writer.key }],
      });
      const enabled = await enableAs(h, key, member.userId);
      if (enabled.ok) throw new Error("Expected the enable to be refused");
      expectCodeWriteRequired(enabled.error);
    },
  );

  concurrentTest(
    "enabling one with only readOnly steps is allowed without code:write",
    async () => {
      const h = await createRunnerHarness("cw-enable-ro");
      const member = await addAdmin(h);
      await member.setRole("read");
      const reader = await h.createStep("reader");
      const key = await publishSchedule(h, {
        routes: [{ kind: "step", to: reader.key }],
      });
      expect((await enableAs(h, key, member.userId)).ok).toBe(true);
    },
  );

  concurrentTest(
    "enabling one whose pipeline has a readWrite node is refused without code:write",
    async () => {
      const h = await createRunnerHarness("cw-enable-pipe");
      const member = await addAdmin(h);
      await member.setRole("read");
      const pipeline = await h.createPipeline(
        await h.createStep("writer", { repoMode: "readWrite" }),
      );
      const key = await publishSchedule(h, {
        routes: [{ kind: "pipeline", to: pipeline.key }],
      });
      const enabled = await enableAs(h, key, member.userId);
      if (enabled.ok) throw new Error("Expected the enable to be refused");
      expectCodeWriteRequired(enabled.error);
    },
  );

  concurrentTest(
    "one whose enabler lost code:write fails to fire a readWrite step, naming who must re-enable it",
    async () => {
      const h = await createRunnerHarness("cw-fire-step");
      const member = await addAdmin(h);
      const writer = await h.createStep("writer", { repoMode: "readWrite" });
      const key = await publishSchedule(h, {
        routes: [{ kind: "step", to: writer.key }],
      });
      await unwrapAsync(
        h.apiClient.api
          .projects({ projectId: h.projectId })
          .automations({ key })
          .enable.post(undefined, { headers: member.headers }),
      );
      await member.setRole("read");

      const error = await catchError(() => fire(h, key));
      expectCodeWriteRequired(error);
      expect(error.message).toContain(`@${member.username}`);
      expect(error.message).toContain("re-enable");
      expect(error.message).not.toContain("@example.com");
    },
  );

  concurrentTest(
    "one whose enabler lost code:write fails to fire a readWrite pipeline",
    async () => {
      const h = await createRunnerHarness("cw-fire-pipe");
      const member = await addAdmin(h);
      const pipeline = await h.createPipeline(
        await h.createStep("writer", { repoMode: "readWrite" }),
      );
      const key = await publishSchedule(h, {
        routes: [{ kind: "pipeline", to: pipeline.key }],
      });
      await unwrapAsync(
        h.apiClient.api
          .projects({ projectId: h.projectId })
          .automations({ key })
          .enable.post(undefined, { headers: member.headers }),
      );
      await member.setRole("read");

      expectCodeWriteRequired(await catchError(() => fire(h, key)));
    },
  );

  concurrentTest(
    "one whose enabler lost code:write still fires a readOnly step",
    async () => {
      const h = await createRunnerHarness("cw-fire-ro");
      const member = await addAdmin(h);
      const reader = await h.createStep("reader");
      const key = await publishSchedule(h, {
        routes: [{ kind: "step", to: reader.key }],
      });
      await unwrapAsync(
        h.apiClient.api
          .projects({ projectId: h.projectId })
          .automations({ key })
          .enable.post(undefined, { headers: member.headers }),
      );
      await member.setRole("read");

      expect((await fire(h, key)).outcome).toBe("fired");
    },
  );
});
