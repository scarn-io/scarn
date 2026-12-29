/**
 * What a Runs page of pipeline runs costs in queries: the pipeline rows read
 * a summary of each run (no visit documents, lanes or full Task runs), so
 * no visit JSON is read, and the pinned documents come from the version
 * cache once warm. Eight queries: the project and its memberships, the page
 * and the counts, the runs and their visits, the open questions and the
 * usernames. A `query` naming pipelines, people, items and automations adds
 * one: every name resolves in a single statement.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import pg from "pg";
import { runWithSqlClient } from "@/lib/db";
import { seedPipelineRunCases } from "./project-runs-cases";
import {
  createRunsProject,
  listRuns,
  type RunsProject,
} from "./project-runs-test-support";

const TRANSACTION_CONTROL = /^\s*(begin|commit|rollback|savepoint|release)\b/i;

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

describe("project runs: pipeline page query count", () => {
  const { pool, statements } = countingPool();
  let project: RunsProject;

  beforeAll(async () => {
    project = await createRunsProject();
    await seedPipelineRunCases(project);
  });

  afterAll(async () => {
    await pool.end();
  });

  const pageQueries = async (query?: string) => {
    statements.length = 0;
    const page = await runWithSqlClient(
      pool,
      async () =>
        await listRuns(
          project.owner,
          project.projectId,
          query === undefined ? {} : { query },
        ),
    );
    return {
      page,
      queries: statements.filter((text) => !TRANSACTION_CONTROL.test(text)),
    };
  };

  test("a page of pipeline runs reads no visit documents, lanes or Task run rows", async () => {
    await pageQueries();
    const { page, queries } = await pageQueries();

    expect(page.runs.filter((run) => run.type === "pipeline")).toHaveLength(8);
    const all = queries.join("\n");
    expect(all).not.toContain('"input_json"');
    expect(all).not.toContain('"result_json"');
    expect(all).not.toContain('"routing_json"');
    expect(all).not.toContain('"app"."lanes"');
    expect(all).not.toContain('"app"."lane_groups"');
    expect(all).not.toContain('"app"."node_visit_questions"."comment_id"');
    expect(all).not.toContain('"tool_call_json"');
    expect(all).not.toContain('"definition_json"');
    expect(queries).toHaveLength(8);
  });

  test("a query's names resolve in one statement", async () => {
    await pageQueries();
    const { page, queries } = await pageQueries(
      'pipeline:Review,"Ship it" -by:someone,nightly -item:#nope -step:Lint -schedule:daily',
    );

    expect(page.runs.filter((run) => run.type === "pipeline")).toHaveLength(8);
    expect(page.problems).toHaveLength(6);
    expect(queries).toHaveLength(9);
  });
});
