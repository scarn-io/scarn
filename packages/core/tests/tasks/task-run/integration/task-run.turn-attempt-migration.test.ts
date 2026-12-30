/**
 * The migration that makes a run "attempt n of turn m": it numbers each
 * Task's existing runs by turn and attempt, fails all but the latest of a
 * Task's live runs as `abandoned`, and then allows one queued or running run
 * per Task. Replayed against the old shape, followed by the migration that
 * drops `number` and `reason`.
 */
import { describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import type { DbExecutor } from "@/lib/db/db-executor";
import { projects, taskRuns } from "@/lib/db/schema";
import type { TaskRunStatus } from "@/tasks/task-run/contracts/task-run-terms";
import { migrationStatementsIncluding } from "tests/lib/db/core-migrations";
import { expectPgError } from "tests/lib/db/orchestration-schema-test-support";
import {
  seedTaskPrerequisites,
  seedTaskRunParent,
} from "tests/lib/db/seed-task-prerequisites";

const TURN_ATTEMPT_BACKFILL = "Backfill each Task's runs in `number` order";

/** The statements that number runs by turn and attempt, in the order they run. */
const turnAttemptStatements = () =>
  migrationStatementsIncluding(TURN_ATTEMPT_BACKFILL, [
    'ADD COLUMN "turn" integer',
    'ADD COLUMN "attempt" integer',
    TURN_ATTEMPT_BACKFILL,
    'ALTER COLUMN "turn" SET NOT NULL',
    'ALTER COLUMN "attempt" SET NOT NULL',
    'CREATE UNIQUE INDEX "task_runs_task_id_turn_attempt_unique"',
    "A Task may hold one queued or running run",
    'CREATE UNIQUE INDEX "task_runs_task_id_live_unique"',
  ]);

/** The statements that then drop `number` and `reason`. */
const dropNumberReasonStatements = () =>
  migrationStatementsIncluding(TURN_ATTEMPT_BACKFILL, [
    'DROP INDEX "app"."task_runs_task_id_number_unique"',
    'DROP COLUMN "number"',
    'DROP COLUMN "reason"',
    'DROP TYPE "task_run_reason"',
  ]);

/** Thrown to roll back the migration's writes once they are read. */
class Rollback extends Error {}

const rethrowUnlessRollback = (error: Error) => {
  if (!(error instanceof Rollback)) {
    throw error;
  }
};

type OldRun = {
  reason: "initial" | "retry" | "continuation";
  status: TaskRunStatus;
};

const seedTask = async (): Promise<{
  projectId: UuidV7;
  workItemId: UuidV7;
  taskId: UuidV7;
}> => {
  const projectId = createUuidV7();
  await getDb()
    .insert(projects)
    .values({
      id: projectId,
      name: "turn/attempt migration",
      slug: `turn-attempt-migration-${crypto.randomUUID()}`,
      gitUrl: "https://github.com/example/test-project.git",
      createdByUserId: createUuidV7(),
      orgId: createUuidV7(),
    });
  const { workItemId } = await seedTaskPrerequisites(projectId);
  const { taskId } = await seedTaskRunParent({ projectId, workItemId });
  return { projectId, workItemId, taskId };
};

type MigratedRun = {
  number: number;
  turn: number;
  attempt: number;
  status: string;
  error_code: string | null;
  claimed: boolean;
  completed: boolean;
};

/**
 * Rolls `task_runs` back to its shape before the turn/attempt migration
 * (`number` and the `task_run_reason` enum, no `turn` or `attempt`), inserts
 * `runs` as one Task's runs numbered 1.., replays that migration and returns
 * those runs as it left them; then replays the migration that drops `number`
 * and `reason`. Everything is rolled back.
 */
const migrate = async (runs: OldRun[]) => {
  const { projectId, workItemId, taskId } = await seedTask();
  let migrated: MigratedRun[] = [];
  await getDb()
    .transaction(async (tx: DbExecutor) => {
      await tx.execute(
        sql.raw(
          `DROP INDEX "app"."task_runs_task_id_live_unique";
           ALTER TABLE "app"."task_runs" DROP COLUMN "turn", DROP COLUMN "attempt";
           CREATE TYPE "task_run_reason" AS ENUM('initial', 'retry', 'continuation');
           ALTER TABLE "app"."task_runs" ADD COLUMN "number" integer, ADD COLUMN "reason" "task_run_reason";
           CREATE UNIQUE INDEX "task_runs_task_id_number_unique" ON "app"."task_runs" ("task_id","number");`,
        ),
      );
      for (const [index, run] of runs.entries()) {
        await tx.execute(sql`
          INSERT INTO "app"."task_runs" ("id", "task_id", "number", "reason", "project_id", "work_item_id", "status", "claim_token", "lease_expires_at")
          VALUES (${createUuidV7()}, ${taskId}, ${index + 1}, ${run.reason}, ${projectId}, ${workItemId}, ${run.status},
            ${run.status === "running" ? "token" : null},
            ${run.status === "running" ? "2026-01-01T00:00:00.000Z" : null})
        `);
      }
      for (const statement of turnAttemptStatements()) {
        await tx.execute(sql.raw(statement));
      }
      const rows = await tx.execute<MigratedRun>(sql`
        SELECT "number", "turn", "attempt", "status",
          "error_json"->>'code' AS error_code,
          "claim_token" IS NOT NULL AS claimed,
          "completed_at" IS NOT NULL AS completed
        FROM "app"."task_runs"
        WHERE "task_id" = ${taskId}
        ORDER BY "number"
      `);
      migrated = rows.rows;
      for (const statement of dropNumberReasonStatements()) {
        await tx.execute(sql.raw(statement));
      }
      throw new Rollback();
    })
    .catch(rethrowUnlessRollback);
  return migrated;
};

describe("task_runs turn/attempt migration", () => {
  test("a reply starts a new turn and a retry is the turn's next attempt", async () => {
    const migrated = await migrate([
      { reason: "initial", status: "failed" },
      { reason: "retry", status: "yielded" },
      { reason: "continuation", status: "failed" },
      { reason: "retry", status: "failed" },
      { reason: "retry", status: "succeeded" },
    ]);

    expect(migrated.map(({ turn, attempt }) => [turn, attempt])).toEqual([
      [1, 1],
      [1, 2],
      [2, 1],
      [2, 2],
      [2, 3],
    ]);
  });

  test("a Task's older live runs are failed as abandoned and its latest kept", async () => {
    const migrated = await migrate([
      { reason: "initial", status: "running" },
      { reason: "retry", status: "queued" },
      { reason: "retry", status: "running" },
    ]);

    expect(
      migrated.map(({ status, error_code, claimed, completed }) => ({
        status,
        errorCode: error_code,
        claimed,
        completed,
      })),
    ).toEqual([
      {
        status: "abandoned",
        errorCode: "TASK_ABANDONED",
        claimed: false,
        completed: true,
      },
      {
        status: "abandoned",
        errorCode: "TASK_ABANDONED",
        claimed: false,
        completed: true,
      },
      { status: "running", errorCode: null, claimed: true, completed: false },
    ]);
  });

  test("a second queued run for the same Task is refused", async () => {
    const { projectId, workItemId, taskId } = await seedTask();
    const run = (attempt: number) => ({
      id: createUuidV7(),
      taskId,
      projectId,
      workItemId,
      turn: 1,
      attempt,
      status: "queued" as const,
    });
    await getDb().insert(taskRuns).values(run(1));

    await expectPgError(
      async () => await getDb().insert(taskRuns).values(run(2)),
      { code: "23505", constraint: "task_runs_task_id_live_unique" },
    );
  });

  test("the same turn and attempt twice for one Task is refused", async () => {
    const { projectId, workItemId, taskId } = await seedTask();
    const run = () => ({
      id: createUuidV7(),
      taskId,
      projectId,
      workItemId,
      turn: 1,
      attempt: 1,
      status: "failed" as const,
    });
    await getDb().insert(taskRuns).values(run());

    await expectPgError(
      async () => await getDb().insert(taskRuns).values(run()),
      { code: "23505", constraint: "task_runs_task_id_turn_attempt_unique" },
    );
  });
});
