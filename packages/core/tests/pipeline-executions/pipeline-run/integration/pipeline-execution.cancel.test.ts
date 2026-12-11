import { beforeAll, describe, expect } from "bun:test";
import { serialTest } from "tests/utils";
import { chainedPipelineDocument } from "tests/pipeline-definitions/pipeline-test-support";
import { createPipelineRunHarness } from "./pipeline-run-test-support";

describe("pipeline execution cancel", () => {
  const harness = createPipelineRunHarness("pipeline-run-cancel");

  beforeAll(async () => {
    await harness.setUp();
  });

  const chain = (...nodeIds: string[]) =>
    chainedPipelineDocument(
      harness.uniqueKey("cancel"),
      nodeIds.map((nodeId) => ({
        nodeId,
        stepKey: harness.requireSetup().stepKey,
      })),
    );

  serialTest(
    "cancelling a run cancels its open visit and its queued Task",
    async () => {
      const { executionId } = await harness.startRun(chain("first", "second"));
      const queuedTaskId = harness.visitOf(
        await harness.getRun(executionId),
        "first",
      ).tasks[0]?.taskId;
      if (!queuedTaskId) {
        throw new Error("Expected a queued Task");
      }

      const cancelled = await harness.apiClient.api["pipeline-executions"]({
        pipelineExecutionId: executionId,
      }).cancel.put(undefined, { headers: harness.requireSetup().headers });
      expect(cancelled.data).toMatchObject({
        runStatus: "cancelled",
        status: "cancelled",
      });
      expect(
        harness.visitOf(await harness.getRun(executionId), "first"),
      ).toMatchObject({ status: "cancelled" });
      expect((await harness.getTaskRun(queuedTaskId)).status).toBe("cancelled");
    },
  );
});
