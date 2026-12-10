import { beforeAll, describe, expect } from "bun:test";
import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { automationSchedules, automations } from "@/lib/db/schema";
import { concurrentTest, unwrapAsync } from "tests/utils";
import {
  createAutomationFixture,
  projectAutomationDocument,
  publishAutomationRequest,
  type AutomationFixture,
} from "../../automation/integration/automation-test-support";
import { groupRowOf } from "./concurrency-group-test-support";

const scheduleRule = (
  fixture: AutomationFixture,
  key: string,
  concurrency?: { max: number; waiting: number },
) => ({
  key,
  event: "schedule",
  cron: "0 * * * *",
  ...(concurrency ? { concurrency } : {}),
  next: { routes: [{ kind: "step", to: fixture.planStepKey }] },
});

const publish = async (
  fixture: AutomationFixture,
  key: string,
  rules: readonly object[],
) =>
  await unwrapAsync(
    publishAutomationRequest(
      fixture,
      projectAutomationDocument(key, rules),
      fixture.headers,
    ),
  );

const liveScheduleId = async (
  fixture: AutomationFixture,
  key: string,
  ruleKey: string,
) => {
  const [row] = await getDb()
    .select({ id: automationSchedules.id })
    .from(automationSchedules)
    .innerJoin(
      automations,
      eq(automations.id, automationSchedules.automationId),
    )
    .where(
      and(
        eq(automations.projectId, fixture.projectId),
        eq(automations.key, key),
        eq(automationSchedules.key, ruleKey),
        isNull(automationSchedules.removedAt),
      ),
    );
  if (!row) {
    throw new Error(`No live schedule '${ruleKey}' on '${key}'`);
  }
  return row.id;
};

describe("schedule concurrency groups", () => {
  let fixture: AutomationFixture;

  beforeAll(async () => {
    fixture = await createAutomationFixture("schedule-concurrency-groups");
  });

  concurrentTest(
    "syncing a schedule creates its group with the schedule's limit",
    async () => {
      const key = `hourly-${crypto.randomUUID()}`;
      await publish(fixture, key, [
        scheduleRule(fixture, "hourly", { max: 2, waiting: 4 }),
        scheduleRule(fixture, "default"),
      ]);

      const hourly = await liveScheduleId(fixture, key, "hourly");
      const defaulted = await liveScheduleId(fixture, key, "default");
      expect(
        await groupRowOf(fixture.projectId, "schedule", hourly),
      ).toMatchObject({ per: "project", max: 2, waiting: 4, deletedAt: null });
      expect(
        await groupRowOf(fixture.projectId, "schedule", defaulted),
      ).toMatchObject({ per: "project", max: 1, waiting: 0, deletedAt: null });
    },
  );

  concurrentTest(
    "publishing a schedule again updates its group's limit",
    async () => {
      const key = `hourly-${crypto.randomUUID()}`;
      await publish(fixture, key, [scheduleRule(fixture, "hourly")]);
      const scheduleId = await liveScheduleId(fixture, key, "hourly");
      const before = await groupRowOf(
        fixture.projectId,
        "schedule",
        scheduleId,
      );

      await publish(fixture, key, [
        scheduleRule(fixture, "hourly", { max: 3, waiting: 1 }),
      ]);

      const after = await groupRowOf(fixture.projectId, "schedule", scheduleId);
      expect(after.id).toBe(before.id);
      expect(after).toMatchObject({ max: 3, waiting: 1, deletedAt: null });
    },
  );

  concurrentTest(
    "removing a schedule soft deletes its group and keeps its limit",
    async () => {
      const key = `hourly-${crypto.randomUUID()}`;
      await publish(fixture, key, [
        scheduleRule(fixture, "hourly", { max: 2, waiting: 1 }),
      ]);
      const scheduleId = await liveScheduleId(fixture, key, "hourly");

      await publish(fixture, key, [
        {
          key: "work-item-created",
          event: "workItem.created",
          next: { routes: [{ kind: "skip" }] },
        },
      ]);

      const row = await groupRowOf(fixture.projectId, "schedule", scheduleId);
      expect(row.deletedAt).not.toBeNull();
      expect(row).toMatchObject({ max: 2, waiting: 1 });
    },
  );
});
