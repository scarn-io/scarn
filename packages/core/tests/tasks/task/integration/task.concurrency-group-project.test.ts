import { describe, expect } from "bun:test";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { ConversationEntity } from "@/conversations/conversation/domain/conversation-entity";
import { getDb } from "@/lib/db";
import { automations } from "@/lib/db/schema";
import type { Result } from "@/lib/result";
import { AutomationScheduleEntity } from "@/pipeline-definitions/automation/domain/automation-schedule-entity";
import {
  startTaskFromStepDefinition,
  type StandaloneTaskSubject,
  type StartedTask,
} from "@/tasks/task/application/start-task-from-step-definition";
import type { ConcurrencyGroupFullError } from "@/tasks/task/application/task-group";
import { concurrentTest, unwrapAsync } from "tests/utils";
import {
  createConcurrencyGroupHarness,
  membershipsOf,
  type Step,
} from "./concurrency-group-test-support";

const NOW = new Date("2026-11-02T12:00:00.000Z");

/**
 * A step with `concurrency: { per: "project" }` has one group for the whole
 * project, and every Task of the step joins it: on any work item, on none, on
 * a conversation (the Slack path) or started by a schedule.
 */
describe("Project-wide step concurrency groups", () => {
  const {
    appContext,
    apiClient,
    requireSetup,
    createStep,
    seedItem,
    postTask,
  } = createConcurrencyGroupHarness("concurrency-project");

  const startOn = async (
    step: Step,
    subject: StandaloneTaskSubject,
  ): Promise<Result<StartedTask, ConcurrencyGroupFullError>> => {
    const stepDefinition = await appContext.stepDefinitionRepo.load(step.id);
    if (!stepDefinition) {
      throw new Error("Expected the step definition");
    }
    return await getDb().transaction(
      async (tx) =>
        await startTaskFromStepDefinition(
          stepDefinition,
          {
            ...subject,
            projectId: requireSetup().projectId,
            inputJson: null,
            executionTimeoutSeconds: null,
            startedByUserId: null,
          },
          appContext,
          tx,
        ),
    );
  };

  const openConversation = async () =>
    (
      await appContext.conversationRepo.create(
        ConversationEntity.open({
          projectId: requireSetup().projectId,
          now: NOW,
        }),
      )
    ).id;

  const seedSchedule = async (concurrency: {
    max: number;
    waiting: number;
  }) => {
    const { projectId } = requireSetup();
    const automationId = createUuidV7();
    await getDb()
      .insert(automations)
      .values({
        id: automationId,
        projectId,
        key: `scheduled-${crypto.randomUUID()}`,
        scope: "project",
        enabled: true,
      });
    const schedule = await appContext.automationScheduleRepo.insert(
      AutomationScheduleEntity.create(
        automationId,
        {
          key: "poll",
          cron: "*/15 * * * *",
          timezone: "UTC",
          concurrency,
          concurrencyGroups: [],
        },
        NOW,
      ),
    );
    return { scheduleId: schedule.id, concurrency };
  };

  let tick = 0;
  const scheduled = (schedule: {
    scheduleId: UuidV7;
    concurrency: { max: number; waiting: number };
  }): StandaloneTaskSubject => {
    tick += 1;
    return {
      workItemId: null,
      schedule: {
        ...schedule,
        concurrencyGroupKeys: [],
        scheduledFor: new Date(NOW.getTime() + tick * 60_000),
      },
    };
  };

  const startedTask = (
    result: Result<StartedTask, ConcurrencyGroupFullError>,
  ) => {
    if (!result.ok) {
      throw result.error;
    }
    return result.value.task;
  };

  const deployPreview = () =>
    createStep(
      { max: 1, waiting: 0, per: "project" },
      { key: `deploy-preview-${crypto.randomUUID()}` },
    );

  concurrentTest("Tasks on different work items share one group", async () => {
    const step = await deployPreview();
    const first = await seedItem();
    const second = await seedItem();

    const { task } = await unwrapAsync(postTask(first, step));
    const dropped = await postTask(second, step);

    expect(await membershipsOf(task.id)).toEqual([
      { kind: "step", name: step.key, per: "project", scope: "" },
    ]);
    expect(dropped.error?.status).toBe(409);
    expect(dropped.error?.value).toMatchObject({
      code: "Scarn.ConcurrencyGroupFull",
      meta: {
        stepKey: step.key,
        group: { kind: "step", name: step.key, scope: null },
        heldBy: [task.id],
      },
    });
  });

  concurrentTest(
    "a Task with no work item, started on a conversation, joins it",
    async () => {
      const step = await deployPreview();
      const conversationId = await openConversation();

      const task = startedTask(
        await startOn(step, { workItemId: null, conversationId }),
      );
      const dropped = await postTask(await seedItem(), step);

      expect(await membershipsOf(task.id)).toEqual([
        { kind: "step", name: step.key, per: "project", scope: "" },
      ]);
      expect(dropped.error?.status).toBe(409);
    },
  );

  concurrentTest("a repo chat joins no group", async () => {
    const { projectId, headers } = requireSetup();

    const chat = await unwrapAsync(
      apiClient.api
        .projects({ projectId })
        .conversations.post({ body: "How does deploy work?" }, { headers }),
    );

    if (!chat.taskId) {
      throw new Error("Expected the chat's Task");
    }
    expect(await membershipsOf(chat.taskId)).toEqual([]);
  });

  concurrentTest(
    "a scheduled Task joins its schedule's group and the step's",
    async () => {
      const step = await createStep({ max: 5, waiting: 0, per: "project" });
      const schedule = await seedSchedule({ max: 5, waiting: 0 });

      const task = startedTask(await startOn(step, scheduled(schedule)));

      const memberships = await membershipsOf(task.id);
      expect(memberships.map(({ kind }) => kind).sort()).toEqual([
        "schedule",
        "step",
      ]);
      expect(memberships).toContainEqual({
        kind: "schedule",
        name: schedule.scheduleId,
        per: "project",
        scope: "",
      });
      expect(memberships).toContainEqual({
        kind: "step",
        name: step.key,
        per: "project",
        scope: "",
      });
    },
  );

  concurrentTest(
    "a scheduled Task is dropped when its schedule's group is full",
    async () => {
      const step = await createStep({ max: 5, waiting: 0, per: "project" });
      const schedule = await seedSchedule({ max: 1, waiting: 0 });
      const holder = startedTask(await startOn(step, scheduled(schedule)));

      const dropped = await startOn(step, scheduled(schedule));

      expect(dropped.ok).toBe(false);
      expect(dropped.ok ? null : dropped.error.group).toEqual({
        kind: "schedule",
        name: schedule.scheduleId,
        scope: "",
      });
      expect(dropped.ok ? null : dropped.error.heldBy).toEqual([holder.id]);
    },
  );

  concurrentTest(
    "a scheduled Task is dropped when its step's group is full",
    async () => {
      const step = await deployPreview();
      const schedule = await seedSchedule({ max: 5, waiting: 5 });
      const { task: holder } = await unwrapAsync(
        postTask(await seedItem(), step),
      );

      const dropped = await startOn(step, scheduled(schedule));

      expect(dropped.ok).toBe(false);
      expect(dropped.ok ? null : dropped.error.group).toEqual({
        kind: "step",
        name: step.key,
        scope: "",
      });
      expect(dropped.ok ? null : dropped.error.heldBy).toEqual([holder.id]);
    },
  );
});
