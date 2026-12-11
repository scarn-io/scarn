import { beforeAll, beforeEach, describe, expect } from "bun:test";
import { AnalyticsEvents } from "@scarn/observability/analytics/events";
import {
  createUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import { serialTest } from "tests/utils";
import { chainedPipelineDocument } from "tests/pipeline-definitions/pipeline-test-support";
import { RecordingAnalytics } from "@/lib/analytics/recording-analytics";
import type { PipelineRunEndedPort } from "@/pipeline-executions/pipeline-run/application/pipeline-run-ended-port";
import type { RunCompletion } from "@/pipeline-executions/pipeline-run/domain/run-completion";
import { createPipelineRunHarness } from "./pipeline-run-test-support";

/**
 * Phase 3 of `docs/plans/slack-mention-pipelines.md`: the run-ended port is
 * told once per completion, in the transaction that ended the run.
 */
describe("pipeline run ended port", () => {
  const ended: {
    runId: UuidV7;
    runStatus: string;
    completion: RunCompletion;
  }[] = [];
  let extraCompletions: RunCompletion[] = [];
  const analytics = new RecordingAnalytics();
  const harness = createPipelineRunHarness("pipeline-run-ended-port", {
    analytics,
    pipelineRunEnded: (promoteHeldRuns): PipelineRunEndedPort => ({
      async ended(run, completion, tx) {
        ended.push({ runId: run.id, runStatus: run.status, completion });
        const effects = await promoteHeldRuns.ended(run, completion, tx);
        return {
          ...effects,
          completions: [...effects.completions, ...extraCompletions],
        };
      },
    }),
  });

  beforeAll(async () => {
    await harness.setUp();
  });

  beforeEach(() => {
    ended.length = 0;
    extraCompletions = [];
    analytics.calls.length = 0;
  });

  const chain = (...nodeIds: string[]) =>
    chainedPipelineDocument(
      harness.uniqueKey("run-ended"),
      nodeIds.map((nodeId) => ({
        nodeId,
        stepKey: harness.requireSetup().stepKey,
      })),
    );

  const endedFor = (runId: UuidV7) =>
    ended.filter((each) => each.runId === runId);

  serialTest(
    "a run that stays open isn't told; one that succeeds is, once",
    async () => {
      const { executionId, workItemId } = await harness.startRun(
        chain("first", "second"),
      );
      await harness.complete(await harness.claimOne(workItemId), "succeeded");
      expect(endedFor(executionId)).toEqual([]);

      await harness.complete(await harness.claimOne(workItemId), "succeeded");
      expect(endedFor(executionId)).toMatchObject([
        {
          runStatus: "succeeded",
          completion: { pipelineRunId: executionId, status: "succeeded" },
        },
      ]);
    },
  );

  serialTest("a run that fails is told once", async () => {
    const { executionId, workItemId } = await harness.startRun(chain("only"));
    await harness.complete(await harness.claimOne(workItemId), "failed", null, {
      message: "boom",
    });
    expect(endedFor(executionId)).toMatchObject([
      { runStatus: "failed", completion: { status: "failed" } },
    ]);
  });

  serialTest("a cancelled run is told once", async () => {
    const { executionId } = await harness.startRun(chain("only"));
    const cancelled = await harness.apiClient.api["pipeline-executions"]({
      pipelineExecutionId: executionId,
    }).cancel.put(undefined, { headers: harness.requireSetup().headers });
    expect(cancelled.error).toBeNull();
    expect(endedFor(executionId)).toMatchObject([
      { runStatus: "cancelled", completion: { status: "cancelled" } },
    ]);
  });

  serialTest(
    "a reopened run is told again when it ends a second time",
    async () => {
      const { executionId, workItemId } = await harness.startRun(chain("only"));
      await harness.complete(await harness.claimOne(workItemId), "succeeded");
      const finished = await harness.getRun(executionId);

      const rerun = await harness
        .visitRoutes(executionId, harness.visitOf(finished, "only").id)
        .rerun.post(undefined, { headers: harness.requireSetup().headers });
      expect(rerun.error).toBeNull();
      expect(endedFor(executionId)).toHaveLength(1);

      await harness.complete(
        await harness.claimOne(workItemId),
        "failed",
        null,
        {
          message: "again",
        },
      );
      expect(
        endedFor(executionId).map((each) => each.completion.status),
      ).toEqual(["succeeded", "failed"]);
    },
  );

  serialTest(
    "every run a Task's transaction ends is reported after it commits",
    async () => {
      const { executionId, workItemId } = await harness.startRun(chain("only"));
      const other: RunCompletion = {
        pipelineRunId: createUuidV7(),
        projectId: harness.requireSetup().projectId,
        triggeredByUserId: harness.requireSetup().userId,
        status: "cancelled",
        durationMs: 0,
      };
      extraCompletions = [other];

      await harness.complete(await harness.claimOne(workItemId), "succeeded");

      expect(
        analytics
          .callsFor(AnalyticsEvents.PipelineRunCompleted)
          .map((call) => [
            call.properties.pipeline_run_id,
            call.properties.status,
          ]),
      ).toEqual([
        [executionId, "succeeded"],
        [other.pipelineRunId, "cancelled"],
      ]);
    },
  );
});
