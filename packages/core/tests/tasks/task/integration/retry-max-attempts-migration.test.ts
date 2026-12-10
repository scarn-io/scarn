/**
 * The `retry_max_attempts_counts_every_attempt` data migration brings v1
 * `step_definitions`, `tasks` and `pipeline_graph_versions` rows to v2 (each
 * `retry[].maxAttempts` +1), the same as the v1 readers do on read. Runs the
 * migration's SQL against the golden v1 fixtures in a scratch database.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { getTestDatabaseUrl } from "@scarn/local-dev/test-db";
import pg from "pg";
import { readStoredPipelineDocument } from "@/pipeline-definitions/pipeline-graph/contracts/pipeline-graph-version-stored";
import { migrationStatementsIncluding } from "tests/lib/db/core-migrations";
import v1MultiNodeFixture from "tests/pipeline-definitions/pipeline-graph/fixtures/v1-multi-node.json";
import v2MultiNodeFixture from "tests/pipeline-definitions/pipeline-graph/fixtures/v2-multi-node.json";
import v1RetryGrantsConcurrencyFixture from "tests/pipeline-definitions/step-definition/fixtures/v1-retry-grants-concurrency.json";
import v2RetryGrantsConcurrencyFixture from "tests/pipeline-definitions/step-definition/fixtures/v2-retry-grants-concurrency.json";
import v1AgentTaskFixture from "../fixtures/v1-agent.json";
import v2AgentTaskFixture from "../fixtures/v2-agent.json";

const databaseName = `retry_max_attempts_${crypto.randomUUID().replaceAll("-", "")}`;
let admin: pg.Client | undefined;
let db: pg.Client;
let databaseCreated = false;

beforeAll(async () => {
  const url = new URL(await getTestDatabaseUrl());
  admin = new pg.Client({ connectionString: url.toString() });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${databaseName}"`);
  databaseCreated = true;
  url.pathname = `/${databaseName}`;
  db = new pg.Client({ connectionString: url.toString() });
  await db.connect();
  await db.query(`
    CREATE SCHEMA app;
    CREATE TABLE app.step_definitions (
      id text PRIMARY KEY, schema_version integer NOT NULL,
      retry_json jsonb NOT NULL DEFAULT '[]'
    );
    CREATE TABLE app.tasks (
      id text PRIMARY KEY, schema_version integer NOT NULL, retry_json jsonb
    );
    CREATE TABLE app.pipeline_graph_versions (
      id text PRIMARY KEY, schema_version integer NOT NULL,
      definition_json jsonb NOT NULL
    );
  `);
}, 30_000);

afterAll(async () => {
  if (databaseCreated) await db.end();
  if (admin) {
    if (databaseCreated) await admin.query(`DROP DATABASE "${databaseName}"`);
    await admin.end();
  }
});

const RETRY_PLUS_ONE = '"app"."scarn_retry_plus_one"';

/** The function, the three v1 → v2 updates, then dropping the function. */
const retryMigrationStatements = () =>
  migrationStatementsIncluding(`CREATE FUNCTION ${RETRY_PLUS_ONE}`, [
    `CREATE FUNCTION ${RETRY_PLUS_ONE}`,
    'UPDATE "app"."step_definitions"\nSET\n  "retry_json" = "app"."scarn_retry_plus_one"',
    'UPDATE "app"."tasks"\nSET\n  "retry_json" = CASE',
    'UPDATE "app"."pipeline_graph_versions" AS v',
    `DROP FUNCTION ${RETRY_PLUS_ONE}`,
  ]);

const runMigration = async () => {
  for (const statement of retryMigrationStatements()) {
    await db.query(statement);
  }
};

const rowOf = async (table: string, id: string) =>
  (
    await db.query<{ schema_version: number; json: unknown }>(
      `SELECT schema_version,
         ${table === "pipeline_graph_versions" ? "definition_json" : "retry_json"} AS json
       FROM app.${table} WHERE id = $1`,
      [id],
    )
  ).rows[0];

describe("retry maxAttempts data migration", () => {
  test("rewrites v1 rows to the v2 fixtures, leaves v2 rows alone, and is safe to run twice", async () => {
    const insert = (
      table: string,
      column: string,
      id: string,
      version: number,
      json: object | null,
    ) =>
      db.query(
        `INSERT INTO app.${table} (id, schema_version, ${column}) VALUES ($1, $2, $3)`,
        [id, version, json === null ? null : JSON.stringify(json)],
      );
    await insert(
      "step_definitions",
      "retry_json",
      "step-v1",
      1,
      v1RetryGrantsConcurrencyFixture.retryJson,
    );
    await insert(
      "step_definitions",
      "retry_json",
      "step-v2",
      2,
      v2RetryGrantsConcurrencyFixture.retryJson,
    );
    await insert("step_definitions", "retry_json", "step-zero", 1, [
      { on: ["Scarn.All"], maxAttempts: 0 },
    ]);
    await insert(
      "tasks",
      "retry_json",
      "task-v1",
      1,
      v1AgentTaskFixture.retryJson,
    );
    await insert("tasks", "retry_json", "task-null", 1, null);
    await insert(
      "tasks",
      "retry_json",
      "task-v2",
      2,
      v2AgentTaskFixture.retryJson,
    );
    await insert(
      "pipeline_graph_versions",
      "definition_json",
      "graph-v1",
      1,
      v1MultiNodeFixture.definitionJson,
    );
    await insert(
      "pipeline_graph_versions",
      "definition_json",
      "graph-v2",
      2,
      v2MultiNodeFixture.definitionJson,
    );

    await runMigration();
    await runMigration();

    expect(await rowOf("step_definitions", "step-v1")).toEqual({
      schema_version: 2,
      json: v2RetryGrantsConcurrencyFixture.retryJson,
    });
    expect(await rowOf("step_definitions", "step-v2")).toEqual({
      schema_version: 2,
      json: v2RetryGrantsConcurrencyFixture.retryJson,
    });
    expect(await rowOf("step_definitions", "step-zero")).toEqual({
      schema_version: 2,
      json: [{ on: ["Scarn.All"], maxAttempts: 1 }],
    });
    expect(await rowOf("tasks", "task-v1")).toEqual({
      schema_version: 2,
      json: v2AgentTaskFixture.retryJson,
    });
    expect(await rowOf("tasks", "task-null")).toEqual({
      schema_version: 2,
      json: null,
    });
    expect(await rowOf("tasks", "task-v2")).toEqual({
      schema_version: 2,
      json: v2AgentTaskFixture.retryJson,
    });

    const graph = await rowOf("pipeline_graph_versions", "graph-v1");
    expect(graph).toEqual({
      schema_version: 2,
      json: v2MultiNodeFixture.definitionJson,
    });
    expect(
      readStoredPipelineDocument(graph?.schema_version ?? 0, {
        definitionJson: graph?.json,
      }),
    ).toEqual(
      readStoredPipelineDocument(1, {
        definitionJson: v1MultiNodeFixture.definitionJson,
      }),
    );
    expect(await rowOf("pipeline_graph_versions", "graph-v2")).toEqual({
      schema_version: 2,
      json: v2MultiNodeFixture.definitionJson,
    });
  });
});
