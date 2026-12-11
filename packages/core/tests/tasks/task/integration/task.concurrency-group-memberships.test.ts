import { describe, expect } from "bun:test";
import { and, eq } from "drizzle-orm";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import {
  automations,
  concurrencyGroups,
  taskConcurrencyGroups,
} from "@/lib/db/schema";
import { Result } from "@/lib/result";
import { AutomationScheduleEntity } from "@/pipeline-definitions/automation/domain/automation-schedule-entity";
import { startTaskFromStepDefinition } from "@/tasks/task/application/start-task-from-step-definition";
import { concurrentTest, unwrapAsync } from "tests/utils";
import {
  createConcurrencyGroupHarness,
  membershipsOf,
  type Step,
} from "./concurrency-group-test-support";

const NOW = new Date("2026-11-02T12:00:00.000Z");

/**
 * Every new Task stores the groups it joins (`TaskGroup.groupsOf`): its
 * step's group on its work item, and the group of the schedule that started
 * it. Counting doesn't read them yet.
 */
describe("Task concurrency group memberships", () => {
  const {
    appContext,
    apiClient,
    requireSetup,
    createStep,
    seedItem,
    postTask,
    startTask,
    tasksOn,
  } = createConcurrencyGroupHarness("concurrency-memberships");

  const stepGroupRow = async (key: string) => {
    const [row] = await getDb()
      .select()
      .from(concurrencyGroups)
      .where(
        and(
          eq(concurrencyGroups.projectId, requireSetup().projectId),
          eq(concurrencyGroups.kind, "step"),
          eq(concurrencyGroups.name, key),
        ),
      );
    if (!row) {
      throw new Error(`Expected the group of step ${key}`);
    }
    return row;
  };

  const seedSchedule = async () => {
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
    return await appContext.automationScheduleRepo.insert(
      AutomationScheduleEntity.create(
        automationId,
        {
          key: "poll",
          cron: "*/15 * * * *",
          timezone: "UTC",
          concurrency: { max: 1, waiting: 0 },
          concurrencyGroups: [],
        },
        NOW,
      ),
    );
  };

  const startScheduled = async (step: Step, scheduleId: UuidV7) => {
    const stepDefinition = await appContext.stepDefinitionRepo.load(step.id);
    if (!stepDefinition) {
      throw new Error("Expected the step definition");
    }
    return await getDb().transaction(async (tx) =>
      Result.unwrap(
        await startTaskFromStepDefinition(
          stepDefinition,
          {
            projectId: requireSetup().projectId,
            workItemId: null,
            schedule: {
              scheduleId,
              scheduledFor: NOW,
              concurrency: { max: 1, waiting: 0 },
              concurrencyGroupKeys: [],
            },
            inputJson: null,
            executionTimeoutSeconds: null,
            startedByUserId: null,
          },
          appContext,
          tx,
        ),
      ),
    );
  };

  concurrentTest(
    "a step Task on a work item joins its step's group on that work item",
    async () => {
      const step = await createStep({ max: 2, waiting: 0 });
      const workItemId = await seedItem();

      const { task } = await startTask(workItemId, step);

      expect(await membershipsOf(task.id)).toEqual([
        { kind: "step", name: step.key, per: "workItem", scope: workItemId },
      ]);
    },
  );

  concurrentTest(
    "a step with no limit still has its Tasks join its group",
    async () => {
      const step = await createStep(null);
      const workItemId = await seedItem();

      const { task } = await startTask(workItemId, step);

      expect(await membershipsOf(task.id)).toEqual([
        { kind: "step", name: step.key, per: "workItem", scope: workItemId },
      ]);
    },
  );

  concurrentTest(
    "a missing step group row is created with the step's limit",
    async () => {
      const step = await createStep({ max: 3, waiting: 1 });
      await getDb()
        .delete(concurrencyGroups)
        .where(eq(concurrencyGroups.id, (await stepGroupRow(step.key)).id));
      const workItemId = await seedItem();

      const { task } = await startTask(workItemId, step);

      expect(await membershipsOf(task.id)).toEqual([
        { kind: "step", name: step.key, per: "workItem", scope: workItemId },
      ]);
      expect(await stepGroupRow(step.key)).toMatchObject({
        per: "workItem",
        max: 3,
        waiting: 1,
      });
    },
  );

  concurrentTest(
    "a step Task with no work item joins none of its per-work-item groups",
    async () => {
      const step = await createStep({ max: 1, waiting: 0 });

      const memberships = await getDb().transaction(
        async (tx) =>
          await appContext.taskGroup.groupsOf(
            {
              projectId: requireSetup().projectId,
              workItemId: null,
              pipelineRunId: null,
            },
            {
              step: {
                stepKey: step.key,
                concurrency: { max: 1, waiting: 0 },
                namedGroups: [],
              },
              schedule: null,
            },
            tx,
          ),
      );

      expect(memberships).toEqual([]);
    },
  );

  concurrentTest(
    "a scheduled Task joins only its schedule's group, project-wide",
    async () => {
      const step = await createStep({ max: 1, waiting: 0 });
      const schedule = await seedSchedule();

      const { task } = await startScheduled(step, schedule.id);

      expect(await membershipsOf(task.id)).toEqual([
        { kind: "schedule", name: schedule.id, per: "project", scope: "" },
      ]);
    },
  );

  concurrentTest("a prompt Task joins no group", async () => {
    const { projectId, headers } = requireSetup();
    const workItemId = await seedItem();

    const { task } = await unwrapAsync(
      apiClient.api.tasks.post(
        { projectId, workItemId, prompt: "Look around.", inputJson: null },
        { headers },
      ),
    );

    expect(await membershipsOf(task.id)).toEqual([]);
  });

  concurrentTest(
    "a dropped arrival writes no Task and no membership",
    async () => {
      const step = await createStep({ max: 1, waiting: 0 });
      const workItemId = await seedItem();
      const { task: holder } = await startTask(workItemId, step);

      const dropped = await postTask(workItemId, step);

      expect(dropped.error?.status).toBe(409);
      expect((await tasksOn(workItemId)).map((each) => each.id)).toEqual([
        holder.id,
      ]);
      const group = await stepGroupRow(step.key);
      const rows = await getDb()
        .select({ taskId: taskConcurrencyGroups.taskId })
        .from(taskConcurrencyGroups)
        .where(eq(taskConcurrencyGroups.concurrencyGroupId, group.id));
      expect(rows).toEqual([{ taskId: holder.id }]);
    },
  );
});
