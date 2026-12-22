import { afterAll, beforeAll, describe, expect } from "bun:test";
import pg from "pg";
import type { PipelineDocument } from "@scarn/sdk/contracts/pipeline-document";
import type { ObjectStore } from "@/artifacts/object-store";
import { parseUuidV7 } from "@/common/contracts/uuid-v7";
import { runWithSqlClient } from "@/lib/db";
import { serialTest, unwrapAsync } from "tests/utils";
import { createQuestionHarness } from "tests/pipeline-executions/pipeline-run/integration/question-test-support";

const TRANSACTION_CONTROL = /^\s*(begin|commit|rollback|savepoint|release)\b/i;
const FULL_RUN_READ = /inner join "app"\."tasks"/i;
const PROJECT_READ = /from "app"\."projects"/i;
const LEAN_RUN_READ = /^select "id", "work_branch", "session_object_key"/i;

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

const presigningObjectStore: ObjectStore = {
  putObject: () => Promise.resolve({ sizeBytes: 0 }),
  getObject: () => Promise.resolve(null),
  getObjectStream: () => Promise.resolve(null),
  getPresignedGetUrl: (key: string) =>
    Promise.resolve(`https://store.test/get/${key}`),
  getPresignedPutUrl: (key: string) =>
    Promise.resolve(`https://store.test/put/${key}`),
  deleteObject: () => Promise.resolve(),
  headObject: () => Promise.resolve(null),
  deletePrefix: () => Promise.resolve({ deletedCount: 0 }),
  copyObject: () => Promise.resolve(null),
};

/**
 * What `POST /task-runs/:id/worker-context` costs in queries for the
 * continuation of a yielded run that saved its session: the project is read
 * once for both the permission check and the context, the run itself is the
 * only full run read, and steering and session restore share one lean read
 * of the previous run.
 */
describe("task run worker context query count", () => {
  const { harness, headers } = createQuestionHarness(
    "task-run-worker-context-query-count",
    { objectStore: presigningObjectStore },
  );
  const { pool, statements } = countingPool();

  beforeAll(async () => {
    await harness.setUp();
  });

  afterAll(async () => {
    await pool.end();
  });

  const yieldDocument = (): PipelineDocument => ({
    schemaVersion: 1,
    key: harness.uniqueKey("worker-context-query-count"),
    start: { to: "evaluate" },
    nodes: {
      evaluate: {
        kind: "step",
        step: harness.requireSetup().stepKey,
        next: { routes: [{ to: "done" }] },
      },
      done: { kind: "succeed" },
    },
  });

  serialTest(
    "a restored continuation reads the project once and the previous run once, leanly",
    async () => {
      const started = await harness.startRun(yieldDocument());
      const workItemId = parseUuidV7(started.workItemId);
      const claimed = await harness.claimOne(workItemId);
      const runRoutes = harness.apiClient.api["task-runs"]({
        taskRunId: claimed.taskId,
      });
      const upload = await unwrapAsync(
        runRoutes["session-upload-url"].post(
          { claimToken: claimed.claimToken, sizeBytes: 128 },
          { headers: headers() },
        ),
      );
      await unwrapAsync(
        runRoutes.yields.post(
          {
            claimToken: claimed.claimToken,
            message: "Should the fix target v1 or v2?",
            workBranch: "scarn/evaluate-1",
            createdFromBranch: "main",
            sessionObjectKey: upload.objectKey,
            sessionRestored: null,
          },
          { headers: headers() },
        ),
      );
      const { conversationId } = harness.visitOf(
        await harness.getRun(started.executionId),
        "evaluate",
      );
      if (!conversationId) {
        throw new Error("Expected a conversation");
      }
      await unwrapAsync(
        harness.apiClient.api
          .conversations({ conversationId })
          .messages.post({ body: "Target v2." }, { headers: headers() }),
      );
      const next = await harness.claimOne(workItemId);

      statements.length = 0;
      const context = await runWithSqlClient(pool, async () =>
        unwrapAsync(
          harness.apiClient.api["task-runs"]({ taskRunId: next.taskId })[
            "worker-context"
          ].post({ claimToken: next.claimToken }, { headers: headers() }),
        ),
      );

      expect(context.restoreSession?.downloadUrl).toBe(
        `https://store.test/get/${upload.objectKey}`,
      );
      expect(context.previousRun?.taskRunId).toBe(claimed.taskId);
      expect(context.baseWorkBranch).toBe("scarn/evaluate-1");
      const queries = statements.filter(
        (text) => !TRANSACTION_CONTROL.test(text),
      );
      expect(queries.filter((text) => FULL_RUN_READ.test(text))).toHaveLength(
        1,
      );
      expect(queries.filter((text) => PROJECT_READ.test(text))).toHaveLength(1);
      expect(queries.filter((text) => LEAN_RUN_READ.test(text))).toHaveLength(
        1,
      );
      expect(queries).toHaveLength(20);
    },
    30_000,
  );
});
