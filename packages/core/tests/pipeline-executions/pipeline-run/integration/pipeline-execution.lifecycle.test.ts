import { beforeAll, describe, expect } from "bun:test";
import { serialTest } from "tests/utils";
import { chainedPipelineDocument } from "tests/pipeline-definitions/pipeline-test-support";
import { recordingWorkNotifier } from "tests/tasks/task-run/recording-work-notifier";
import { createPipelineRunHarness } from "./pipeline-run-test-support";

describe("pipeline execution lifecycle", () => {
  const harness = createPipelineRunHarness("pipeline-run-lifecycle");

  beforeAll(async () => {
    await harness.setUp();
  });

  const chain = (...nodeIds: string[]) =>
    chainedPipelineDocument(
      harness.uniqueKey("lifecycle"),
      nodeIds.map((nodeId) => ({
        nodeId,
        stepKey: harness.requireSetup().stepKey,
      })),
    );

  serialTest(
    "a two-step run is queued, then running, then advances and succeeds",
    async () => {
      harness.setTime("2026-06-01T09:00:00.000Z");
      const { execution, executionId, workItemId } = await harness.startRun(
        chain("first", "second"),
      );
      expect(execution).toMatchObject({
        runStatus: "active",
        status: "queued",
        endNodeId: null,
      });
      expect(execution.visits.map((visit) => visit.nodeId)).toEqual(["first"]);

      const first = await harness.claimOne(workItemId);
      expect((await harness.getRun(executionId)).status).toBe("running");
      await harness.complete(first, "succeeded", { summary: "first done" });

      const afterFirst = await harness.getRun(executionId);
      expect(harness.visitOf(afterFirst, "first")).toMatchObject({
        status: "succeeded",
        result: { summary: "first done" },
        resultTaskId: first.taskId,
      });
      expect(harness.visitOf(afterFirst, "second")).toMatchObject({
        status: "active",
        fromVisitId: harness.visitOf(afterFirst, "first").id,
        transition: { kind: "route", index: 0 },
      });
      expect(afterFirst.status).toBe("queued");

      const second = await harness.claimOne(workItemId);
      await harness.complete(second, "succeeded");

      const finished = await harness.getRun(executionId);
      expect(finished).toMatchObject({
        runStatus: "succeeded",
        status: "succeeded",
        endNodeId: "done",
        error: null,
      });
      expect(finished.completedAt).toBe("2026-06-01T09:00:00.000Z");
    },
  );
});

describe("pipeline execution lifecycle: work notifications", () => {
  const { workNotifier, enqueued } = recordingWorkNotifier();
  const harness = createPipelineRunHarness("pipeline-run-notify", {
    workNotifier,
  });

  beforeAll(async () => {
    await harness.setUp();
  });

  serialTest(
    "starting a run and advancing it to the next step notify the project",
    async () => {
      const { projectId, stepKey } = harness.requireSetup();
      const { workItemId } = await harness.startRun(
        chainedPipelineDocument(harness.uniqueKey("notify"), [
          { nodeId: "first", stepKey },
          { nodeId: "second", stepKey },
        ]),
      );
      expect(enqueued).toEqual([projectId]);

      await harness.complete(await harness.claimOne(workItemId), "succeeded");

      expect(enqueued).toEqual([projectId, projectId]);
    },
  );
});
