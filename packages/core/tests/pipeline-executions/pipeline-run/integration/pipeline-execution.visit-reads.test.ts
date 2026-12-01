/**
 * The visit-scoped reads: a visit's thread reads its one visit row and its
 * Task's runs rather than the run's whole history, and a work item's
 * decision waits come from one request instead of each waiting run's
 * detail.
 */
import { afterAll, beforeAll, describe, expect } from "bun:test";
import pg from "pg";
import type { PipelineDocument } from "@scarn/sdk/contracts/pipeline-document";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { runWithSqlClient } from "@/lib/db";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";
import { serialTest } from "tests/utils";
import { chainedPipelineDocument } from "tests/pipeline-definitions/pipeline-test-support";
import { createQuestionHarness } from "./question-test-support";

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

describe("pipeline execution visit reads", () => {
  const { harness, headers, memberWith } = createQuestionHarness(
    "pipeline-run-visit-reads",
  );
  const { pool, statements } = countingPool();

  beforeAll(async () => {
    await harness.setUp();
  });

  afterAll(async () => {
    await pool.end();
  });

  const counted = async <T>(read: () => Promise<T>) => {
    statements.length = 0;
    const result = await runWithSqlClient(pool, read);
    return {
      result,
      queries: statements.filter((text) => !TRANSACTION_CONTROL.test(text)),
    };
  };

  const decisionDocument = (): PipelineDocument => {
    const { stepKey } = harness.requireSetup();
    return {
      schemaVersion: 1,
      key: harness.uniqueKey("visit-reads-decision"),
      start: { to: "draft" },
      nodes: {
        draft: {
          kind: "step",
          step: stepKey,
          next: { routes: [{ to: "review" }] },
        },
        review: {
          kind: "wait",
          for: "decision",
          title: "Review the draft",
          actions: [
            { key: "approve", label: "Approve" },
            { key: "revise", label: "Request changes", body: "required" },
          ],
          next: {
            routes: [
              {
                when: { path: "result.action", op: "equal", value: "approve" },
                to: "done",
              },
            ],
            otherwise: { to: "draft" },
          },
        },
        done: { kind: "succeed" },
      },
    };
  };

  const decisionWaits = (workItemId: UuidV7, authHeaders = headers()) =>
    harness.apiClient.api["work-items"]({ workItemId })["decision-waits"].get({
      headers: authHeaders,
    });

  const thread = (executionId: UuidV7, visitId: UuidV7) =>
    harness
      .visitRoutes(executionId, visitId)
      .thread.get({ headers: headers() });

  serialTest(
    "a visit's thread reads only that visit, not the run's history",
    async () => {
      const { executionId, workItemId } = await harness.startRun(
        chainedPipelineDocument(
          harness.uniqueKey("visit-reads-chain"),
          ["first", "second"].map((nodeId) => ({
            nodeId,
            stepKey: harness.requireSetup().stepKey,
          })),
        ),
      );
      const first = await harness.claimOne(workItemId);
      await harness.complete(first, "succeeded");
      const second = await harness.claimOne(workItemId);
      await harness.complete(second, "succeeded");
      const visit = harness.visitOf(await harness.getRun(executionId), "first");

      const { result, queries } = await counted(() =>
        thread(executionId, visit.id),
      );

      expect(result.error).toBeNull();
      expect(result.data).toMatchObject({ visitId: visit.id, nodeId: "first" });
      expect(result.data?.runs.map((run) => run.taskRunId)).toEqual([
        first.taskId,
      ]);
      expect(
        queries.some(
          (text) =>
            text.includes('"app"."lane_groups"') ||
            text.includes('"app"."lanes"'),
        ),
      ).toBe(false);
      const visitReads = queries.filter((text) =>
        text.includes('"app"."node_visits"'),
      );
      expect(visitReads).toHaveLength(1);
      expect(visitReads[0]).not.toContain('"input"');
      expect(visitReads[0]).not.toContain('"result"');
    },
    30_000,
  );

  serialTest(
    "a thread is 404 for an unknown run, or a visit of another run",
    async () => {
      const { executionId, workItemId } =
        await harness.startRun(decisionDocument());
      await harness.complete(await harness.claimOne(workItemId), "succeeded");
      const other = await harness.startRun(decisionDocument());
      const otherVisit = harness.visitOf(
        await harness.getRun(other.executionId),
        "draft",
      );

      const missingRun = await thread(createUuidV7(), otherVisit.id);
      expect(missingRun.error?.status).toBe(404);
      expect(missingRun.error?.value).toMatchObject({
        code: "PIPELINE_RUN_NOT_FOUND",
      });

      const foreignVisit = await thread(executionId, otherVisit.id);
      expect(foreignVisit.error?.status).toBe(404);
      expect(foreignVisit.error?.value).toMatchObject({
        code: "NODE_VISIT_NOT_FOUND",
      });
    },
    30_000,
  );

  serialTest(
    "a work item's decision waits list its runs' waiting decision visits in one read",
    async () => {
      const { executionId, workItemId } =
        await harness.startRun(decisionDocument());
      expect((await decisionWaits(workItemId)).data).toEqual([]);
      await harness.complete(await harness.claimOne(workItemId), "succeeded");
      const review = harness.visitOf(
        await harness.getRun(executionId),
        "review",
      );

      const { result, queries } = await counted(() =>
        decisionWaits(workItemId),
      );

      expect(result.error).toBeNull();
      expect(
        result.data?.map(({ waitingSince, ...rest }) => {
          expect(Number.isNaN(Date.parse(waitingSince))).toBe(false);
          return rest;
        }),
      ).toEqual([
        {
          pipelineExecutionId: executionId,
          visitId: review.id,
          nodeId: "review",
          title: "Review the draft",
          actions: [
            { key: "approve", label: "Approve", body: "optional" },
            { key: "revise", label: "Request changes", body: "required" },
          ],
        },
      ]);
      expect(
        queries.filter((text) => text.includes('"app"."node_visits"')),
      ).toHaveLength(1);

      await harness
        .visitRoutes(executionId, review.id)
        .decision.post({ action: "approve" }, { headers: headers() });
      expect((await decisionWaits(workItemId)).data).toEqual([]);
    },
    30_000,
  );

  serialTest(
    "decision waits are 404 for an unknown work item and need executions:read",
    async () => {
      const missing = await decisionWaits(createUuidV7());
      expect(missing.error?.status).toBe(404);

      const { workItemId } = await harness.startRun(decisionDocument());
      const reader = await memberWith("read");
      expect((await decisionWaits(workItemId, reader)).error).toBeNull();
      const outsider = await createTestUserAndSession({
        email: `visit-reads-outsider-${crypto.randomUUID()}@example.com`,
      });
      const denied = await decisionWaits(workItemId, {
        ...outsider.authHeaders,
      });
      expect(denied.data).toBeNull();
      expect(denied.error?.status).toBe(403);
    },
    30_000,
  );
});
