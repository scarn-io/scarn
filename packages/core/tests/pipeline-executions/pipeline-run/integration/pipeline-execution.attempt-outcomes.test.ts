/**
 * What starting an attempt does to the run's outcome (ADR 0044): a cancelled
 * run can go on to succeed, a preview starts nothing, and an attempt with
 * nothing to run ends as it starts.
 */
import { beforeAll, describe, expect } from "bun:test";
import { AnalyticsEvents } from "@scarn/observability/analytics/events";
import type { PipelineDocument } from "@scarn/shared-core/pipelines";
import { chainedPipelineDocument } from "tests/pipeline-definitions/pipeline-test-support";
import { serialTest } from "tests/utils";
import {
  createAttemptHarness,
  kept,
  SECOND_AT,
  SETTLED_AT,
  STARTED_AT,
  supersededInTwo,
  takeBoth,
} from "./attempt-test-support";

describe("pipeline execution attempt outcomes", () => {
  const h = createAttemptHarness("pipeline-run-attempt-outcomes");
  const { harness, completeNext, startLeftOnlyRun } = h;

  beforeAll(async () => {
    await harness.setUp();
  });

  const chain = (...nodeIds: string[]) =>
    chainedPipelineDocument(
      harness.uniqueKey("attempts"),
      nodeIds.map((nodeId) => ({
        nodeId,
        stepKey: harness.requireSetup().stepKey,
      })),
    );

  /** `pick` always takes `left`, and fans out over `result.items` to `right`. */
  const itemsDocument = (): PipelineDocument => {
    const document = h.forkDocument();
    const { stepKey } = harness.requireSetup();
    return {
      ...document,
      nodes: {
        ...document.nodes,
        pick: {
          kind: "step",
          step: stepKey,
          next: {
            match: "all",
            overridable: true,
            routes: [
              { to: "left" },
              {
                when: { path: "result.right", op: "equal", value: true },
                to: "right",
                each: { over: "result.items" },
              },
            ],
          },
        },
      },
    };
  };

  serialTest(
    "a cancelled run re-run from a top-level step starts a Task and can succeed",
    async () => {
      harness.setTime(STARTED_AT);
      const { executionId, workItemId } = await harness.startRun(
        chain("first", "second"),
      );
      await completeNext(workItemId);
      harness.setTime(SETTLED_AT);
      expect((await h.cancel(executionId)).error).toBeNull();
      const cancelled = await harness.getRun(executionId);
      expect(cancelled.runStatus).toBe("cancelled");
      const second = harness.visitOf(cancelled, "second");

      harness.setTime(SECOND_AT);
      expect((await h.rerun(executionId, second.id)).error).toBeNull();

      const reopened = await h.storedRun(executionId);
      expect(reopened.run).toMatchObject({
        attemptNumber: 2,
        status: "active",
        cancelledByUserId: null,
        completedAt: null,
      });
      expect(reopened.attempts).toMatchObject([
        {
          number: 1,
          status: "cancelled",
          cancelledByUserId: harness.requireSetup().userId,
          completedAt: new Date(SETTLED_AT),
        },
        { number: 2, kind: "rerun", fromVisitId: second.id, status: null },
      ]);
      expect(h.visitAttempts(reopened)).toEqual([
        { nodeId: "first", status: "succeeded", attemptNumber: 1, ...kept },
        { nodeId: "second", ...supersededInTwo("cancelled") },
        { nodeId: "second", status: "active", attemptNumber: 2, ...kept },
      ]);

      await completeNext(workItemId);
      expect(await harness.getRun(executionId)).toMatchObject({
        runStatus: "succeeded",
        endNodeId: "done",
      });
      expect((await h.storedRun(executionId)).attempts).toEqual(
        reopened.attempts,
      );
    },
    30_000,
  );

  serialTest(
    "previewing an allowed overrule saves no attempt and leaves the run as it was",
    async () => {
      const { executionId, pick } = await startLeftOnlyRun();
      const before = await h.storedRun(executionId);
      harness.setTime(SECOND_AT);

      const previewed = await h.overrule(executionId, pick.id, {
        ...takeBoth,
        preview: true,
      });

      expect(previewed.error).toBeNull();
      expect(previewed.data).toMatchObject({ preview: { reopensRun: true } });
      expect(before.attempts).toEqual([]);
      expect(await h.storedRun(executionId)).toEqual(before);
    },
    30_000,
  );

  serialTest(
    "an overrule that leaves nothing to run starts and ends attempt 2 at once, reporting no second completion",
    async () => {
      harness.setTime(STARTED_AT);
      const { executionId, workItemId } =
        await harness.startRun(itemsDocument());
      await completeNext(workItemId, { right: true, items: [] });
      harness.setTime(SETTLED_AT);
      await completeNext(workItemId);
      const settled = await harness.getRun(executionId);
      expect(settled.runStatus).toBe("succeeded");
      const pick = harness.visitOf(settled, "pick");
      const before = await h.storedRun(executionId);
      const completions = () =>
        h.analytics.calls.filter(
          (call) =>
            call.event === AnalyticsEvents.PipelineRunCompleted &&
            call.properties.pipeline_run_id === executionId,
        );
      expect(completions()).toHaveLength(1);

      harness.setTime(SECOND_AT);
      const sent = await h.overrule(executionId, pick.id, {
        routes: [{ kind: "route", index: 0 }],
        reason: "There was nothing to do on the right",
      });

      expect(sent.error).toBeNull();
      const after = await h.storedRun(executionId);
      expect(after.run).toEqual({
        ...before.run,
        attemptNumber: 2,
        completedAt: new Date(SECOND_AT),
        updatedAt: after.run.updatedAt,
      });
      expect(after.attempts).toMatchObject([
        {
          number: 1,
          status: "succeeded",
          completedAt: new Date(SETTLED_AT),
        },
        {
          number: 2,
          kind: "overrule",
          fromVisitId: pick.id,
          startedAt: new Date(SECOND_AT),
          status: null,
        },
      ]);
      expect(h.visitAttempts(after)).toEqual(h.visitAttempts(before));
      expect(after.tasks).toEqual(before.tasks);
      expect(completions()).toHaveLength(1);
    },
    30_000,
  );
});
