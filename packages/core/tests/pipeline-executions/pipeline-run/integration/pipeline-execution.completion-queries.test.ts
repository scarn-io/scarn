/**
 * What a step's completion (`POST /task-runs/:id/completions`) reads from
 * `tasks`: the completion locks the step's Task once and passes it on. The
 * pipeline engine then reads that Task once as it advances, creates the next
 * step's Task (reading its step's concurrency group row and storing its
 * membership) and locks it as it queues its run. Checking the Task's other
 * runs reads `task_runs` alone, never every run joined to its Task, and so
 * does the engine's read of the run's visit Tasks.
 */
import { afterAll, beforeAll, describe, expect } from "bun:test";
import pg from "pg";
import { runWithSqlClient } from "@/lib/db";
import { serialTest } from "tests/utils";
import { chainedPipelineDocument } from "tests/pipeline-definitions/pipeline-test-support";
import { createQuestionHarness } from "./question-test-support";

const TRANSACTION_CONTROL = /^\s*(begin|commit|rollback|savepoint|release)\b/i;
const TASK_BY_ID = /\bfrom "app"\."tasks" where "app"\."tasks"\."id" = \$1/i;
const TASK_INSERT = /^\s*insert into "app"\."tasks"/i;
const RUNS_OF_TASK_JOINED =
  /inner join "app"\."tasks"[\s\S]*where "app"\."task_runs"\."task_id" = \$1/i;
const RUNS_BY_IDS_JOINED =
  /inner join "app"\."tasks"[\s\S]*where "app"\."task_runs"\."id" in \(/i;
const RUN_OUTCOMES_BY_IDS =
  /^select "id", "status", "lease_expires_at", "execution_deadline_at", "work_branch", "result_json", "error_json" from "app"\."task_runs" where "app"\."task_runs"\."id" in \(/i;

/** A pool that records the text of every statement its clients run. */
const countingPool = () => {
  const statements: string[] = [];
  const pool = new pg.Pool({
    connectionString: process.env["DATABASE_URL"] ?? "",
    max: 2,
  });
  pool.on("connect", (client) => {
    const query = client.query.bind(client) as (...args: unknown[]) => unknown;
    (client as { query: unknown }).query = (...args: unknown[]) => {
      const [first] = args;
      const text =
        typeof first === "string"
          ? first
          : ((first as { text?: string } | undefined)?.text ?? "");
      statements.push(text);
      return query(...args);
    };
  });
  return { pool, statements };
};

describe("pipeline step completion queries", () => {
  const { harness } = createQuestionHarness("pipeline-run-completion-queries");
  const { pool, statements } = countingPool();

  beforeAll(async () => {
    await harness.setUp();
  });

  afterAll(async () => {
    await pool.end();
  });

  serialTest(
    "a step's completion reads its Task once, locked",
    async () => {
      const { workItemId } = await harness.startRun(
        chainedPipelineDocument(
          harness.uniqueKey("completion-queries"),
          ["first", "second"].map((nodeId) => ({
            nodeId,
            stepKey: harness.requireSetup().stepKey,
          })),
        ),
      );
      const claimed = await harness.claimOne(workItemId);

      statements.length = 0;
      await runWithSqlClient(pool, () =>
        harness.complete(claimed, "succeeded"),
      );
      const queries = statements.filter(
        (text) => !TRANSACTION_CONTROL.test(text),
      );
      const nextTaskCreated = queries.findIndex((text) =>
        TASK_INSERT.test(text),
      );
      expect(nextTaskCreated).toBeGreaterThan(-1);
      const completedTaskReads = queries
        .slice(0, nextTaskCreated)
        .filter((text) => TASK_BY_ID.test(text));

      expect(completedTaskReads).toHaveLength(2);
      expect(completedTaskReads[0]).toMatch(/\bfor update$/i);
      expect(completedTaskReads[1]).not.toMatch(/\bfor update$/i);
      expect(queries.filter((text) => RUNS_OF_TASK_JOINED.test(text))).toEqual(
        [],
      );
      expect(queries.filter((text) => RUNS_BY_IDS_JOINED.test(text))).toEqual(
        [],
      );
      expect(
        queries.filter((text) => RUN_OUTCOMES_BY_IDS.test(text)),
      ).toHaveLength(1);
      expect(queries).toHaveLength(32);
    },
    30_000,
  );
});
