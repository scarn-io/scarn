import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import pg from "pg";
import { createApp } from "@scarn/api/app";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { createScarnTreaty } from "tests/treaty";
import { createAppContext } from "@/lib/di";
import { runWithSqlClient } from "@/lib/db";
import { fixedTimeProvider, unwrapAsync } from "tests/utils";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";
import {
  CODE_STEP_NOW as NOW,
  importGrants,
  importItem as item,
  keyPrefix as prefix,
  startClaimedScheduledRun,
} from "./task-run-code-step-test-support";

const TRANSACTION_CONTROL = /^\s*(begin|commit|rollback|savepoint|release)\b/i;

/**
 * A pool that records the text of every statement its clients run, so a
 * test can count what one request sends to Postgres.
 */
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

/**
 * What `POST /task-runs/:id/work-item-upserts` costs in queries. The Jira
 * import re-sends its newest issue every poll; when nothing is newer the call
 * reads the run's access, the claiming user's permission (project and
 * memberships) and the stored items, and writes nothing.
 */
describe("task run code-step work item upsert query count", () => {
  const appContext = createAppContext({ timeProvider: fixedTimeProvider(NOW) });
  const apiClient = createScarnTreaty(createApp(appContext));
  const { pool, statements } = countingPool();
  let projectId: UuidV7 | undefined;
  let ownerUserId: UuidV7 | undefined;

  beforeAll(async () => {
    const owner = await createTestUserAndSession({
      email: `task-run-upsert-query-count-${crypto.randomUUID()}@example.com`,
    });
    ownerUserId = parseUuidV7(owner.userId);
    const project = await unwrapAsync(
      apiClient.api.projects.post(
        {
          name: "Task Run Upsert Query Count Project",
          description: "Project for counting the import's queries",
          gitUrl: "https://github.com/example/test-project.git",
        },
        { headers: { ...owner.authHeaders } },
      ),
    );
    projectId = parseUuidV7(project.id);
  });

  afterAll(async () => {
    await pool.end();
  });

  test("a call with nothing newer runs 4 queries and writes nothing", async () => {
    if (!projectId || !ownerUserId) {
      throw new Error("Expected setup to complete");
    }
    const p = prefix();
    const claim = await startClaimedScheduledRun(appContext, {
      projectId,
      claimedByUserId: ownerUserId,
      grants: importGrants(p),
    });
    const upsert = async (items: ReturnType<typeof item>[]) =>
      await apiClient.api["task-runs"]({ taskRunId: claim.task.id })[
        "work-item-upserts"
      ].post({ claimToken: claim.claimToken, items });
    await unwrapAsync(upsert([item(`${p}1`, "2026-10-02T00:00:00.000Z")]));

    statements.length = 0;
    const response = await runWithSqlClient(
      pool,
      async () => await upsert([item(`${p}1`, "2026-10-02T00:00:00.000Z")]),
    );

    expect(response.data?.counts).toEqual({
      created: 0,
      updated: 0,
      unchanged: 1,
    });
    const queries = statements.filter(
      (text) => !TRANSACTION_CONTROL.test(text),
    );
    expect(queries).toHaveLength(4);
    expect(queries.some((text) => /\binsert\b|\bupdate\b/i.test(text))).toBe(
      false,
    );
    const workItemReads = queries.filter((text) =>
      text.includes('"app"."work_items"'),
    );
    expect(workItemReads).toHaveLength(1);
    expect(workItemReads[0]).not.toContain('"description"');
    expect(workItemReads[0]).not.toContain('"fields"');
  });
});
