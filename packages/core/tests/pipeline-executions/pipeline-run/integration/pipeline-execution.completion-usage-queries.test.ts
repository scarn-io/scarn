/**
 * What the completion of a step that ends its Task reads to meter usage: it
 * archives the step's log and releases the session an earlier run saved.
 * The owning org comes from the completion's permission grant, so neither
 * looks it up, and the archive's usage is added to the meter in one
 * statement after the pre-flight guard locked it.
 */
import { afterAll, beforeAll, describe, expect } from "bun:test";
import pg from "pg";
import type { PipelineDocument } from "@scarn/sdk/contracts/pipeline-document";
import type { ObjectStore } from "@/artifacts/object-store";
import { parseUuidV7 } from "@/common/contracts/uuid-v7";
import { currentBillingPeriod } from "@/billing/usage-meter/domain/billing-period";
import { runWithSqlClient } from "@/lib/db";
import { serialTest, unwrapAsync } from "tests/utils";
import { createQuestionHarness } from "./question-test-support";

const TRANSACTION_CONTROL = /^\s*(begin|commit|rollback|savepoint|release)\b/i;
const ORG_READ =
  /^select "org_id" from "app"\."projects"|\bfrom "identity"\."(organization|member)"/i;
const USAGE_METER = /"app"\."usage_meters"/i;
const USAGE_METER_LOCK =
  /^select [\s\S]* from "app"\."usage_meters"[\s\S]*for update$/i;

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

const objectStore: ObjectStore = {
  putObject: () => Promise.resolve({ sizeBytes: 120 }),
  getObject: () => Promise.resolve(null),
  getObjectStream: () => Promise.resolve(null),
  getPresignedGetUrl: (key: string) =>
    Promise.resolve(`https://store.test/get/${key}`),
  getPresignedPutUrl: (key: string) =>
    Promise.resolve(`https://store.test/put/${key}`),
  deleteObject: () => Promise.resolve(),
  deletePrefix: () => Promise.resolve({ deletedCount: 0 }),
};

describe("step completion usage metering queries", () => {
  const { harness, headers } = createQuestionHarness(
    "pipeline-run-completion-usage-queries",
    { objectStore },
  );
  harness.setTime(new Date().toISOString());
  const { pool, statements } = countingPool();

  beforeAll(async () => {
    await harness.setUp();
  });

  afterAll(async () => {
    await pool.end();
  });

  const document = (): PipelineDocument => ({
    schemaVersion: 1,
    key: harness.uniqueKey("completion-usage-queries"),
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

  const meter = async () => {
    const org = await harness.appContext.orgRepo.findByProjectId(
      harness.requireSetup().projectId,
    );
    if (!org) {
      throw new Error("Expected the project to have an org");
    }
    return await harness.appContext.usageMeterRepo.loadOrStart(
      org.id,
      currentBillingPeriod(harness.appContext.timeProvider.now()),
      "free",
    );
  };

  serialTest(
    "reads no org and adds the archive's usage without a second lock",
    async () => {
      const started = await harness.startRun(document());
      const workItemId = parseUuidV7(started.workItemId);
      const first = await harness.claimOne(workItemId);
      const taskRun = harness.apiClient.api["task-runs"]({
        taskRunId: first.taskId,
      });
      const { objectKey } = await unwrapAsync(
        taskRun["session-upload-url"].post(
          { claimToken: first.claimToken, sizeBytes: 400 },
          { headers: headers() },
        ),
      );
      await unwrapAsync(
        taskRun.yields.post(
          {
            claimToken: first.claimToken,
            message: "Should the fix target v1 or v2?",
            workBranch: "scarn/evaluate-1",
            createdFromBranch: "main",
            sessionObjectKey: objectKey,
            sessionSizeBytes: 400,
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
      const second = await harness.claimOne(workItemId);
      const before = await meter();

      statements.length = 0;
      await runWithSqlClient(pool, () => harness.complete(second, "succeeded"));
      const queries = statements.filter(
        (text) => !TRANSACTION_CONTROL.test(text),
      );

      const after = await meter();
      expect(after.writes - before.writes).toBe(1);
      // The yield's session is the conversation's latest; ending the Task keeps it.
      expect(after.storageBytes - before.storageBytes).toBe(120);
      expect(queries.filter((text) => ORG_READ.test(text))).toEqual([]);
      expect(
        queries.filter((text) => USAGE_METER_LOCK.test(text)),
      ).toHaveLength(1);
      expect(queries.filter((text) => USAGE_METER.test(text))).toHaveLength(2);
      // Includes rule 5's read of the messages waiting for a next turn.
      expect(queries).toHaveLength(33);
    },
    30_000,
  );
});
