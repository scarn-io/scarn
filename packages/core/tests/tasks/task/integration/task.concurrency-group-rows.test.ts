import { describe, expect } from "bun:test";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { concurrencyGroups } from "@/lib/db/schema";
import { createAppContext } from "@/lib/di";
import { fireSchedule } from "@/pipeline-definitions/automation/application/fire-schedule";
import { TaskEntity } from "@/tasks/task/domain/task-entity";
import {
  createRunnerHarness,
  projectAutomation,
  uniqueKey,
  type RunnerHarness,
} from "tests/pipeline-definitions/automation/integration/automation-runner-test-support";
import { concurrentTest, fixedTimeProvider } from "tests/utils";
import { createConcurrencyGroupHarness } from "./concurrency-group-test-support";

const NOW = new Date("2026-11-02T09:00:00.000Z");

/**
 * Admission reads its limit from the group row and counts the Tasks with a
 * membership of the group: a new step version's limit applies to the next
 * arrival, and a removed schedule's soft-deleted row still promotes its
 * waiting Tasks.
 */
describe("Concurrency group rows", () => {
  const { createStep, seedItem, postTask, startTask } =
    createConcurrencyGroupHarness("concurrency-group-rows");

  concurrentTest(
    "a new step version's limit applies to the next arrival",
    async () => {
      const v1 = await createStep({ max: 1, waiting: 0 });
      const workItemId = await seedItem();
      await startTask(workItemId, v1);
      expect((await postTask(workItemId, v1)).status).toBe(409);

      const v2 = await createStep(
        { max: 2, waiting: 0 },
        { key: v1.key, version: 2 },
      );

      expect((await startTask(workItemId, v1)).task.status).toBe("queued");
      expect((await postTask(workItemId, v2)).status).toBe(409);
    },
  );
});

describe("Concurrency group rows: removed schedules", () => {
  const appContext = createAppContext({ timeProvider: fixedTimeProvider(NOW) });

  const publishRules = async (
    h: RunnerHarness,
    key: string,
    rules: object[],
  ) => {
    await h.publish(projectAutomation(key, rules));
    const automation = await appContext.automationRepo.findByKey(
      h.projectId,
      key,
    );
    if (!automation) {
      throw new Error(`No automation ${key}`);
    }
    return automation;
  };

  concurrentTest(
    "a schedule removed by a publish still promotes its waiting Tasks when a holder ends",
    async () => {
      const h = await createRunnerHarness("rows-removed-schedule");
      const poll = await h.createStep("poll");
      const key = uniqueKey("poller");
      const rule = {
        key: "poll",
        event: "schedule",
        cron: "*/15 * * * *",
        concurrency: { max: 1, waiting: 1 },
        next: { routes: [{ kind: "step", to: poll.key }] },
      };
      const automation = await publishRules(h, key, [rule]);
      const [schedule] =
        await appContext.automationScheduleRepo.listLiveByAutomationId(
          automation.id,
        );
      if (!schedule) {
        throw new Error("Expected the publish to create the schedule");
      }
      const latestVersion = await appContext.automationRepo.loadLatestActiveVersion(
        automation.id,
      );
      const fire = async (minute: number) => {
        const result = await getDb().transaction(
          async (tx) =>
            await fireSchedule(
              {
                schedule,
                automation: { automation, latestVersion },
                scheduledFor: new Date(Date.UTC(2026, 10, 2, 8, minute)),
                startedByUserId: null,
              },
              appContext,
              tx,
            ),
        );
        if (result.outcome !== "fired" || result.taskId === null) {
          throw new Error(`Expected a Task, got ${JSON.stringify(result)}`);
        }
        return result.taskId;
      };
      const holder = await fire(0);
      const waiting = await fire(15);
      expect((await appContext.taskRepo.load(waiting))?.status).toBe(
        "waiting_for_concurrency_slot",
      );

      await publishRules(h, key, []);
      const [row] = await getDb()
        .select()
        .from(concurrencyGroups)
        .where(
          and(
            eq(concurrencyGroups.projectId, h.projectId),
            eq(concurrencyGroups.kind, "schedule"),
            eq(concurrencyGroups.name, schedule.id),
          ),
        );
      expect(row?.deletedAt).not.toBeNull();

      await getDb().transaction(async (tx) => {
        const task = await appContext.taskRepo.load(holder, tx);
        if (!task) {
          throw new Error("Expected the holder");
        }
        const ended = await appContext.taskRepo.save(
          TaskEntity.rehydrate({ ...task.toJSON(), status: "succeeded" }),
          tx,
        );
        await appContext.taskGroup.ended(ended, tx);
      });

      expect((await appContext.taskRepo.load(waiting))?.status).toBe("queued");
    },
  );
});
