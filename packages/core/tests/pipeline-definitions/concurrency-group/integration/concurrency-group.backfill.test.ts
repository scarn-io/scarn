import { beforeAll, describe, expect } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import {
  automationSchedules,
  automations,
  concurrencyGroups,
} from "@/lib/db/schema";
import { migrationStatementsIncluding } from "tests/lib/db/core-migrations";
import { buildAgentStepDefinitionPayload } from "tests/pipeline-definitions/pipeline-test-support";
import { concurrentTest, unwrapAsync } from "tests/utils";
import {
  createAutomationFixture,
  projectAutomationDocument,
  publishAutomationRequest,
  type AutomationFixture,
} from "../../automation/integration/automation-test-support";

const STEP_GROUPS_BACKFILL = "Backfill: every step key gets its own";
const SCHEDULE_GROUPS_BACKFILL = 'WHERE sc."removed_at" IS NULL';

/** The two `INSERT INTO concurrency_groups` statements that backfilled the step and schedule groups. */
const backfillStatements = (): string[] =>
  migrationStatementsIncluding(STEP_GROUPS_BACKFILL, [
    STEP_GROUPS_BACKFILL,
    SCHEDULE_GROUPS_BACKFILL,
  ]);

/** Thrown to roll back the backfill's writes once they are read. */
class Rollback extends Error {}

const rethrowUnlessRollback = (error: Error) => {
  if (!(error instanceof Rollback)) {
    throw error;
  }
};

const byKindAndName = (
  left: { kind: string; name: string },
  right: { kind: string; name: string },
) => (`${left.kind}:${left.name}` < `${right.kind}:${right.name}` ? -1 : 1);

describe("concurrency group backfill", () => {
  let fixture: AutomationFixture;
  let scheduleId: string;
  let removedScheduleId: string;
  let archivedStepKey: string;

  beforeAll(async () => {
    fixture = await createAutomationFixture("concurrency-group-backfill");
    const step = (key: string, version: number, status: "active" | "draft") =>
      unwrapAsync(
        fixture.apiClient.api["step-definitions"].post(
          {
            ...buildAgentStepDefinitionPayload(fixture.projectId, key),
            version,
            concurrency: { max: version, waiting: version },
            status,
          },
          { headers: { ...fixture.headers } },
        ),
      );
    await step("limited", 1, "active");
    await step("limited", 2, "active");
    await step("limited", 3, "draft");
    archivedStepKey = "retired";
    const retired = await step(archivedStepKey, 1, "active");
    await unwrapAsync(
      fixture.apiClient.api["step-definitions"]({
        stepDefinitionId: retired.id,
      }).archive.put(undefined, { headers: { ...fixture.headers } }),
    );

    const rule = (key: string) => ({
      key,
      event: "schedule",
      cron: "0 * * * *",
      concurrency: { max: 2, waiting: 3 },
      next: { routes: [{ kind: "step", to: fixture.planStepKey }] },
    });
    const document = (rules: object[]) =>
      publishAutomationRequest(
        fixture,
        projectAutomationDocument("ticks", rules),
        fixture.headers,
      );
    await unwrapAsync(document([rule("kept"), rule("dropped")]));
    await unwrapAsync(document([rule("kept")]));
    const schedules = await getDb()
      .select({
        id: automationSchedules.id,
        key: automationSchedules.key,
      })
      .from(automationSchedules)
      .innerJoin(
        automations,
        eq(automations.id, automationSchedules.automationId),
      )
      .where(eq(automations.projectId, fixture.projectId));
    scheduleId = schedules.find((row) => row.key === "kept")?.id ?? "";
    removedScheduleId =
      schedules.find((row) => row.key === "dropped")?.id ?? "";
  });

  concurrentTest("gives every step key and live schedule a group", async () => {
    let backfilled: (typeof concurrencyGroups.$inferSelect)[] = [];
    await getDb()
      .transaction(async (tx) => {
        await tx
          .delete(concurrencyGroups)
          .where(eq(concurrencyGroups.projectId, fixture.projectId));
        for (const statement of backfillStatements()) {
          await tx.execute(sql.raw(statement));
        }
        backfilled = await tx
          .select()
          .from(concurrencyGroups)
          .where(eq(concurrencyGroups.projectId, fixture.projectId));
        throw new Rollback();
      })
      .catch(rethrowUnlessRollback);

    expect(
      backfilled
        .map(({ kind, name, per, max, waiting, deletedAt }) => ({
          kind,
          name,
          per,
          max,
          waiting,
          deletedAt,
        }))
        .sort(byKindAndName),
    ).toEqual(
      [
        {
          kind: "step" as const,
          name: "limited",
          per: "workItem" as const,
          max: 2,
          waiting: 2,
          deletedAt: null,
        },
        {
          kind: "step" as const,
          name: fixture.planStepKey,
          per: "workItem" as const,
          max: null,
          waiting: null,
          deletedAt: null,
        },
        {
          kind: "step" as const,
          name: fixture.researchStepKey,
          per: "workItem" as const,
          max: null,
          waiting: null,
          deletedAt: null,
        },
        {
          kind: "step" as const,
          name: archivedStepKey,
          per: "workItem" as const,
          max: 1,
          waiting: 1,
          deletedAt: null,
        },
        {
          kind: "schedule" as const,
          name: scheduleId,
          per: "project" as const,
          max: 2,
          waiting: 3,
          deletedAt: null,
        },
      ].sort(byKindAndName),
    );
    expect(backfilled.map((row) => row.name)).not.toContain(removedScheduleId);
    for (const row of backfilled) {
      expect(row.id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
    }
  });
});
