import { describe, expect } from "bun:test";
import { and, eq, inArray, sql } from "drizzle-orm";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import type { DbExecutor } from "@/lib/db/db-executor";
import {
  automations,
  concurrencyGroups,
  conversations,
  taskConcurrencyGroups,
  tasks,
} from "@/lib/db/schema";
import { AutomationScheduleEntity } from "@/pipeline-definitions/automation/domain/automation-schedule-entity";
import type { TaskStatus } from "@/tasks/task/contracts/task-status";
import { findMigrationStatement } from "tests/lib/db/core-migrations";
import { agentTaskInstructionColumns } from "tests/lib/db/seed-task-prerequisites";
import { concurrentTest } from "tests/utils";
import { createConcurrencyGroupHarness } from "./concurrency-group-test-support";

const NOW = new Date("2026-11-02T12:00:00.000Z");

/**
 * The four statements that backfill live Tasks' memberships: the missing
 * step and schedule groups, then the step and schedule memberships.
 */
const backfillStatements = (): string[] => {
  const { statements, index } = findMigrationStatement(
    "Backfill the concurrency group memberships of every live Task",
  );
  return statements.slice(index, index + 4);
};

/** Thrown to roll back the backfill's writes once they are read. */
class Rollback extends Error {}

const rethrowUnlessRollback = (error: Error) => {
  if (!(error instanceof Rollback)) {
    throw error;
  }
};

/**
 * The migration gives every live Task the memberships `TaskGroup.groupsOf`
 * gives a new one: a step Task on a work item joins its step key's group on
 * that item, a scheduled Task its schedule's group. Ended Tasks and chats
 * join none, and a missing group row is created first.
 */
describe("Task concurrency membership backfill", () => {
  const { appContext, requireSetup, createStep, seedItem } =
    createConcurrencyGroupHarness("membership-backfill");

  const seedSchedule = async (removed: boolean) => {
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
          concurrency: { max: 2, waiting: 3 },
          concurrencyGroups: [],
        },
        NOW,
      ),
    );
    if (removed) {
      await appContext.automationScheduleRepo.update(schedule.remove(NOW));
    }
    return schedule.id;
  };

  let clock = 0;
  const insertTask = async (values: {
    status: TaskStatus;
    workItemId?: UuidV7 | null;
    stepDefinitionId?: UuidV7 | null;
    startedByScheduleId?: UuidV7 | null;
    conversationId?: UuidV7 | null;
  }): Promise<UuidV7> => {
    const id = createUuidV7();
    await getDb()
      .insert(tasks)
      .values({
        id,
        projectId: requireSetup().projectId,
        workItemId: values.workItemId ?? null,
        stepDefinitionId: values.stepDefinitionId ?? null,
        startedByScheduleId: values.startedByScheduleId ?? null,
        scheduledFor: values.startedByScheduleId
          ? new Date(NOW.getTime() + ++clock * 1000)
          : null,
        conversationId: values.conversationId ?? null,
        ...agentTaskInstructionColumns,
        status: values.status,
        schemaVersion: 1,
      });
    return id;
  };

  const runBackfill = async (taskIds: UuidV7[]) => {
    const { projectId } = requireSetup();
    let memberships: {
      taskId: string;
      kind: string;
      name: string;
      scope: string;
    }[] = [];
    let groups: (typeof concurrencyGroups.$inferSelect)[] = [];
    await getDb()
      .transaction(async (tx: DbExecutor) => {
        await tx
          .delete(taskConcurrencyGroups)
          .where(eq(taskConcurrencyGroups.projectId, projectId));
        await tx
          .delete(concurrencyGroups)
          .where(eq(concurrencyGroups.projectId, projectId));
        for (const statement of backfillStatements()) {
          await tx.execute(sql.raw(statement));
        }
        memberships = await tx
          .select({
            taskId: taskConcurrencyGroups.taskId,
            kind: concurrencyGroups.kind,
            name: concurrencyGroups.name,
            scope: taskConcurrencyGroups.scope,
          })
          .from(taskConcurrencyGroups)
          .innerJoin(
            concurrencyGroups,
            eq(concurrencyGroups.id, taskConcurrencyGroups.concurrencyGroupId),
          )
          .where(inArray(taskConcurrencyGroups.taskId, taskIds));
        groups = await tx
          .select()
          .from(concurrencyGroups)
          .where(and(eq(concurrencyGroups.projectId, projectId)));
        throw new Rollback();
      })
      .catch(rethrowUnlessRollback);
    return { memberships, groups };
  };

  concurrentTest(
    "live step and scheduled Tasks get one membership; ended Tasks and chats get none",
    async () => {
      const { projectId } = requireSetup();
      const step = await createStep({ max: 1, waiting: 4 });
      const workItemId = await seedItem();
      const scheduleId = await seedSchedule(false);
      const removedScheduleId = await seedSchedule(true);
      const conversationId = createUuidV7();
      await getDb().insert(conversations).values({
        id: conversationId,
        projectId,
        workItemId: null,
        status: "idle",
      });

      const liveStep = await insertTask({
        status: "running",
        workItemId,
        stepDefinitionId: step.id,
      });
      const waitingStep = await insertTask({
        status: "waiting_for_concurrency_slot",
        workItemId,
        stepDefinitionId: step.id,
      });
      const endedStep = await insertTask({
        status: "succeeded",
        workItemId,
        stepDefinitionId: step.id,
      });
      const promptOnItem = await insertTask({ status: "queued", workItemId });
      const liveScheduled = await insertTask({
        status: "queued",
        stepDefinitionId: step.id,
        startedByScheduleId: scheduleId,
      });
      const removedScheduled = await insertTask({
        status: "waiting_for_concurrency_slot",
        stepDefinitionId: step.id,
        startedByScheduleId: removedScheduleId,
      });
      const endedScheduled = await insertTask({
        status: "failed",
        stepDefinitionId: step.id,
        startedByScheduleId: scheduleId,
      });
      const chat = await insertTask({
        status: "waiting_for_person",
        conversationId,
      });

      const { memberships, groups } = await runBackfill([
        liveStep,
        waitingStep,
        endedStep,
        promptOnItem,
        liveScheduled,
        removedScheduled,
        endedScheduled,
        chat,
      ]);

      const byTask = (taskId: string) =>
        memberships
          .filter((each) => each.taskId === taskId)
          .map(({ kind, name, scope }) => ({ kind, name, scope }));
      const stepGroup = { kind: "step", name: step.key, scope: workItemId };
      expect(byTask(liveStep)).toEqual([stepGroup]);
      expect(byTask(waitingStep)).toEqual([stepGroup]);
      expect(byTask(liveScheduled)).toEqual([
        { kind: "schedule", name: scheduleId, scope: "" },
      ]);
      expect(byTask(removedScheduled)).toEqual([
        { kind: "schedule", name: removedScheduleId, scope: "" },
      ]);
      for (const none of [endedStep, promptOnItem, endedScheduled, chat]) {
        expect(byTask(none)).toEqual([]);
      }

      expect(
        groups
          .map(({ kind, name, per, max, waiting, deletedAt, id }) => ({
            kind,
            name,
            per,
            max,
            waiting,
            deleted: deletedAt !== null,
            v7: /^[0-9a-f]{8}-[0-9a-f]{4}-7/.test(id),
          }))
          .sort((left, right) => (left.name < right.name ? -1 : 1)),
      ).toEqual(
        [
          {
            kind: "step" as const,
            name: step.key,
            per: "workItem" as const,
            max: 1,
            waiting: 4,
            deleted: false,
            v7: true,
          },
          {
            kind: "schedule" as const,
            name: scheduleId,
            per: "project" as const,
            max: 2,
            waiting: 3,
            deleted: false,
            v7: true,
          },
          {
            kind: "schedule" as const,
            name: removedScheduleId,
            per: "project" as const,
            max: 2,
            waiting: 3,
            deleted: true,
            v7: true,
          },
        ].sort((left, right) => (left.name < right.name ? -1 : 1)),
      );
    },
  );
});
