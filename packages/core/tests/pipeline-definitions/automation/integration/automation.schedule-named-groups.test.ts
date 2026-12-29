import type { AutomationDocument } from "@scarn/shared-core/automations";
import { describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import type { UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { automationSchedules } from "@/lib/db/schema";
import { createAppContext } from "@/lib/di";
import { fireSchedule } from "@/pipeline-definitions/automation/application/fire-schedule";
import { TaskEntity } from "@/tasks/task/domain/task-entity";
import { membershipsOf } from "tests/tasks/task/integration/concurrency-group-test-support";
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

const at = (minutes: number) =>
  new Date(Date.UTC(2026, 10, 2, 8, minutes, 0, 0));

const groupsOf = (h: RunnerHarness) =>
  h.apiClient.api.projects({ projectId: h.projectId })["concurrency-groups"];

const defineGroup = async (
  h: RunnerHarness,
  key: string,
  body: { per?: "workItem" | "project"; max: number; waiting: number },
) => {
  await unwrapAsync(groupsOf(h)({ key }).put(body, { headers: h.headers }));
};

const pollRule = (step: Step, concurrencyGroups?: string[]) => ({
  key: "poll",
  event: "schedule",
  cron: "0 * * * *",
  ...(concurrencyGroups ? { concurrencyGroups } : {}),
  next: { routes: [{ kind: "step", to: step.key }] },
});

const putAutomation = async (
  h: RunnerHarness,
  document: Parameters<RunnerHarness["publish"]>[0],
) =>
  await h.apiClient.api
    .projects({ projectId: h.projectId })
    .automations({ key: (document as { key: string }).key })
    .put(
      { document: document as unknown as AutomationDocument },
      { headers: h.headers },
    );

/** Publishes a project automation with one `poll` schedule rule joining `groups`. */
const publishPoll = async (h: RunnerHarness, step: Step, groups: string[]) => {
  const key = uniqueKey("jira-sync");
  await h.publish(projectAutomation(key, [pollRule(step, groups)]));
  const automation = await appContext.automationRepo.findByKey(
    h.projectId,
    key,
  );
  if (!automation) {
    throw new Error(`No automation ${key}`);
  }
  const [schedule] =
    await appContext.automationScheduleRepo.listLiveByAutomationId(
      automation.id,
    );
  if (!schedule) {
    throw new Error("Expected the publish to create the schedule");
  }
  return { key, automation, schedule };
};

const tick = async (
  target: Awaited<ReturnType<typeof publishPoll>>,
  scheduledFor: Date,
) =>
  await getDb().transaction(
    async (tx) =>
      await fireSchedule(
        {
          schedule: target.schedule,
          automation: {
            automation: target.automation,
            latestVersion: await appContext.automationRepo.loadLatestActiveVersion(
              target.automation.id,
              tx,
            ),
          },
          scheduledFor,
        },
        appContext,
        tx,
      ),
  );

const startManual = async (h: RunnerHarness, step: Step, workItemId: UuidV7) =>
  await h.apiClient.api.tasks.post(
    {
      projectId: h.projectId,
      workItemId,
      stepDefinitionId: step.id,
      stepDefinitionVersion: step.version,
      inputJson: null,
    },
    { headers: h.headers },
  );

const runNow = async (h: RunnerHarness, key: string) =>
  await h.apiClient.api
    .projects({ projectId: h.projectId })
    .automations({ key })
    .schedules({ ruleKey: "poll" })
    .runs.post(undefined, { headers: h.headers });

const endTask = async (taskId: UuidV7) => {
  const task = await appContext.taskRepo.load(taskId);
  if (!task) {
    throw new Error(`No Task ${taskId}`);
  }
  await appContext.taskRepo.save(
    TaskEntity.rehydrate({ ...task.toJSON(), status: "succeeded" }),
  );
  await getDb().transaction(async (tx) => {
    await appContext.taskGroup.ended(task, tx);
  });
};

/**
 * A schedule rule can join one named `per: "project"` group
 * (`concurrencyGroups`) besides its own: its ticks then share that group's
 * limit with every step and schedule that names it.
 */
describe("Schedules join named concurrency groups", () => {
  concurrentTest(
    "jiraPoll ticks and a manual jira-sync-now never overlap",
    async () => {
      const h = await createRunnerHarness("schedule-named-overlap");
      const jira = uniqueKey("jira");
      await defineGroup(h, jira, { per: "project", max: 1, waiting: 0 });
      const jiraPoll = await h.createStep("jira_poll");
      const syncNow = await h.createStep("jira_sync_now", {
        concurrencyGroups: [jira],
      });
      const target = await publishPoll(h, jiraPoll, [jira]);
      expect(target.schedule.concurrencyGroupKeys).toEqual([jira]);
      const item = await h.createItem();

      const polled = await tick(target, at(0));
      if (polled.outcome !== "fired" || polled.taskId === null) {
        throw new Error(`Expected a tick Task, got ${JSON.stringify(polled)}`);
      }
      expect(
        (await membershipsOf(polled.taskId)).map(({ kind, name }) => ({
          kind,
          name,
        })),
      ).toEqual([
        { kind: "schedule", name: target.schedule.id },
        { kind: "named", name: jira },
      ]);

      const manual = await startManual(h, syncNow, item);
      expect(manual.error?.status).toBe(409);
      expect(manual.error?.value).toMatchObject({
        code: "Scarn.ConcurrencyGroupFull",
        meta: {
          group: { kind: "named", name: jira, scope: null },
          heldBy: [polled.taskId],
        },
      });

      await endTask(polled.taskId);
      const started = await unwrapAsync(startManual(h, syncNow, item));

      expect(await tick(target, at(15))).toEqual({
        outcome: "skipped",
        group: { kind: "named", name: jira, scope: "" },
        heldBy: [started.task.id],
      });
    },
  );

  concurrentTest(
    "a tick while jira is full records a skip; Run now answers 409 naming jira",
    async () => {
      const h = await createRunnerHarness("schedule-named-full");
      const jira = uniqueKey("jira");
      await defineGroup(h, jira, { per: "project", max: 1, waiting: 0 });
      const syncNow = await h.createStep("jira_sync_now", {
        concurrencyGroups: [jira],
      });
      const jiraPoll = await h.createStep("jira_poll");
      const target = await publishPoll(h, jiraPoll, [jira]);
      const holder = await unwrapAsync(
        startManual(h, syncNow, await h.createItem()),
      );

      expect(await tick(target, at(0))).toEqual({
        outcome: "skipped",
        group: { kind: "named", name: jira, scope: "" },
        heldBy: [holder.task.id],
      });
      const [row] = await getDb()
        .select()
        .from(automationSchedules)
        .where(eq(automationSchedules.id, target.schedule.id));
      expect(row).toMatchObject({
        lastSkippedAt: NOW,
        skippedCountSinceFire: 1,
      });

      const now = await runNow(h, target.key);
      expect(now.error?.status).toBe(409);
      expect(now.error?.value).toMatchObject({
        code: "Scarn.ConcurrencyGroupFull",
        meta: {
          group: { kind: "named", name: jira, scope: null },
          heldBy: [holder.task.id],
        },
      });
      expect(now.error?.value.detail).toContain(`"${jira}"`);
    },
  );

  concurrentTest(
    "a rule naming a per-work-item group, an unknown group or two groups fails to publish",
    async () => {
      const h = await createRunnerHarness("schedule-named-publish");
      const branch = uniqueKey("branch");
      const jira = uniqueKey("jira");
      await defineGroup(h, branch, { per: "workItem", max: 1, waiting: 0 });
      await defineGroup(h, jira, { per: "project", max: 1, waiting: 0 });
      const poll = await h.createStep("poll");
      const key = uniqueKey("jira-sync");

      const perWorkItem = await putAutomation(
        h,
        projectAutomation(key, [pollRule(poll, [branch])]),
      );
      expect(perWorkItem.error?.status).toBe(422);
      expect(perWorkItem.error?.value).toMatchObject({
        code: "CONCURRENCY_GROUP_NEEDS_WORK_ITEM",
        meta: { name: branch, scheduleKey: "poll" },
      });

      const unknown = uniqueKey("nope");
      const missing = await putAutomation(
        h,
        projectAutomation(key, [pollRule(poll, [unknown])]),
      );
      expect(missing.error?.status).toBe(422);
      expect(missing.error?.value).toMatchObject({
        code: "CONCURRENCY_GROUP_NOT_FOUND",
        meta: { names: [unknown] },
      });

      const two = await putAutomation(
        h,
        projectAutomation(key, [pollRule(poll, [jira, branch])]),
      );
      expect(two.error?.status).toBe(422);
      expect(two.error?.value).toMatchObject({
        code: "CONCURRENCY_GROUP_LIMIT_EXCEEDED",
      });
      expect(
        await appContext.automationRepo.findByKey(h.projectId, key),
      ).toBeNull();
    },
  );

  concurrentTest(
    "a group a live schedule names can't be deleted until the rule is gone",
    async () => {
      const h = await createRunnerHarness("schedule-named-in-use");
      const jira = uniqueKey("jira");
      await defineGroup(h, jira, { per: "project", max: 1, waiting: 0 });
      const poll = await h.createStep("poll");
      const target = await publishPoll(h, poll, [jira]);

      const refused = await groupsOf(h)({ key: jira }).delete(undefined, {
        headers: h.headers,
      });
      expect(refused.error?.status).toBe(409);
      expect(refused.error?.value).toMatchObject({
        code: "CONCURRENCY_GROUP_IN_USE",
        meta: { stepKeys: [], scheduleIds: [target.schedule.id] },
      });

      await h.publish(projectAutomation(target.key, [pollRule(poll)]));
      expect(
        (await appContext.automationScheduleRepo.load(target.schedule.id))
          ?.concurrencyGroupKeys,
      ).toEqual([]);
      expect(
        await unwrapAsync(
          groupsOf(h)({ key: jira }).delete(undefined, { headers: h.headers }),
        ),
      ).toEqual({ deleted: true });
    },
  );
});
