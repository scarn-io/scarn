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
  buildStepDefinitionPayload,
  createPipelineLinkedTask,
} from "./task-run-test-support";

const NOW = new Date("2026-06-01T09:00:00.000Z");
const TRANSACTION_CONTROL = /^\s*(begin|commit|rollback|savepoint|release)\b/i;
const ORG_READ = /\bfrom "identity"\."organization/i;
const FULL_RUN_READ = /inner join "app"\."tasks"/i;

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
 * What `POST /task-runs/claims` costs in queries with the live log feed
 * configured: the permission check also yields the project's org, and the
 * expired-run scan reads ids only, so no claim reads the org or a full run
 * before claiming.
 */
describe("task run claims query count", () => {
  const appContext = createAppContext({
    timeProvider: fixedTimeProvider(NOW),
    logFeedConnection: {
      url: "https://feed.example.com",
      tokenSecret: "log-feed-secret",
    },
  });
  const apiClient = createScarnTreaty(createApp(appContext));
  const { pool, statements } = countingPool();
  let setup:
    | {
        projectId: UuidV7;
        stepKey: string;
        headers: { authorization: string };
      }
    | undefined;

  beforeAll(async () => {
    const owner = await createTestUserAndSession({
      email: `task-run-claims-query-count-${crypto.randomUUID()}@example.com`,
    });
    const project = await unwrapAsync(
      apiClient.api.projects.post(
        {
          name: "Task Run Claims Query Count Project",
          description: "Project for counting a claim's queries",
          gitUrl: "https://github.com/example/test-project.git",
        },
        { headers: { ...owner.authHeaders } },
      ),
    );
    const projectId = parseUuidV7(project.id);
    const stepKey = `claims-query-count-${crypto.randomUUID()}`;
    await unwrapAsync(
      apiClient.api["step-definitions"].post(
        buildStepDefinitionPayload(projectId, stepKey),
        { headers: { ...owner.authHeaders } },
      ),
    );
    setup = { projectId, stepKey, headers: owner.authHeaders };
  });

  afterAll(async () => {
    await pool.end();
  });

  test("one claim reads neither the org nor a full run before claiming", async () => {
    if (!setup) {
      throw new Error("Expected setup to complete");
    }
    const { projectId, stepKey, headers } = setup;
    const queued = await createPipelineLinkedTask(
      apiClient,
      headers,
      projectId,
      stepKey,
    );

    statements.length = 0;
    const claims = await runWithSqlClient(pool, async () =>
      unwrapAsync(
        apiClient.api["task-runs"].claims.post(
          {
            projectId,
            workerId: "claims-query-count-worker",
            batchSize: 1,
            leaseDurationSeconds: 30,
            workItemId: queued.workItemId,
          },
          { headers },
        ),
      ),
    );

    expect(claims.map((claim) => claim.task.id)).toEqual([queued.id]);
    expect(claims[0]?.logFeed).not.toBeNull();
    const queries = statements.filter(
      (text) => !TRANSACTION_CONTROL.test(text),
    );
    expect(queries.filter((text) => ORG_READ.test(text))).toEqual([]);
    const claimIndex = queries.findIndex((text) =>
      /^\s*update "app"\."task_runs"/i.test(text),
    );
    expect(claimIndex).toBeGreaterThan(-1);
    expect(
      queries.slice(0, claimIndex).filter((text) => FULL_RUN_READ.test(text)),
    ).toEqual([]);
    expect(queries).toHaveLength(7);
  });
});
