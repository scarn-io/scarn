import { beforeAll, describe, expect } from "bun:test";
import type { PipelineDocument } from "@scarn/sdk/contracts/pipeline-document";
import { serialTest } from "tests/utils";
import { chainedPipelineDocument } from "tests/pipeline-definitions/pipeline-test-support";
import { createPipelineRunHarness } from "./pipeline-run-test-support";

describe("pipeline execution timeouts", () => {
  const harness = createPipelineRunHarness("pipeline-run-timeouts");

  beforeAll(async () => {
    await harness.setUp();
  });

  const chain = (...nodeIds: string[]) =>
    chainedPipelineDocument(
      harness.uniqueKey("timeouts"),
      nodeIds.map((nodeId) => ({
        nodeId,
        stepKey: harness.requireSetup().stepKey,
      })),
    );

  serialTest(
    "a Task that outlives its node's timeout fails the run with Scarn.Timeout",
    async () => {
      const { stepKey } = harness.requireSetup();
      harness.setTime("2026-06-01T10:00:00.000Z");
      const { executionId, workItemId } = await harness.startRun({
        schemaVersion: 1,
        key: harness.uniqueKey("timeout"),
        start: { to: "slow" },
        nodes: {
          slow: {
            kind: "step",
            step: stepKey,
            timeoutSeconds: 15,
            next: {
              routes: [{ to: "done" }],
            },
          },
          done: { kind: "succeed" },
        },
      });
      const slow = await harness.claimOne(workItemId);

      harness.setTime("2026-06-01T10:00:16.000Z");
      const heartbeat = await harness.apiClient.api["task-runs"]({
        taskRunId: slow.taskId,
      }).heartbeat.put(
        { claimToken: slow.claimToken, leaseDurationSeconds: 30 },
        { headers: harness.requireSetup().headers },
      );
      expect(heartbeat.data?.status).toBe("timeout");

      const failed = await harness.getRun(executionId);
      expect(failed).toMatchObject({
        runStatus: "failed",
        error: { name: "Scarn.Timeout" },
        completedAt: "2026-06-01T10:00:16.000Z",
      });
      expect(harness.visitOf(failed, "slow").tasks[0]?.status).toBe("timeout");
    },
  );

  serialTest(
    "a Task whose lease lapses is abandoned and fails the run with Scarn.HeartbeatTimeout",
    async () => {
      harness.setTime("2026-06-01T11:00:00.000Z");
      const { executionId, workItemId } = await harness.startRun(
        chain("quiet"),
      );
      const quiet = await harness.claimOne(workItemId, 30);

      harness.setTime("2026-06-01T11:00:31.000Z");
      expect(await harness.claim(workItemId)).toHaveLength(0);

      expect((await harness.getTaskRun(quiet.taskId)).status).toBe("abandoned");
      expect(await harness.getRun(executionId)).toMatchObject({
        runStatus: "failed",
        error: { name: "Scarn.HeartbeatTimeout" },
      });
    },
  );

  serialTest(
    "an abandoned Task with a retry queues a fresh attempt",
    async () => {
      const { stepKey } = harness.requireSetup();
      harness.setTime("2026-06-01T12:00:00.000Z");
      const document: PipelineDocument = {
        schemaVersion: 1,
        key: harness.uniqueKey("abandon-retry"),
        start: { to: "quiet" },
        nodes: {
          quiet: {
            kind: "step",
            step: stepKey,
            retry: [{ on: ["Scarn.HeartbeatTimeout"], maxAttempts: 2 }],
            next: {
              routes: [{ to: "done" }],
            },
          },
          done: { kind: "succeed" },
        },
      };
      const { executionId, workItemId } = await harness.startRun(document);
      const firstAttempt = await harness.claimOne(workItemId, 30);

      harness.setTime("2026-06-01T12:00:31.000Z");
      const [secondAttempt] = await harness.claim(workItemId);
      if (!secondAttempt) {
        throw new Error("Expected the retry to be claimable");
      }
      expect(secondAttempt.taskId).not.toBe(firstAttempt.taskId);
      await harness.complete(secondAttempt, "succeeded");

      expect((await harness.getRun(executionId)).runStatus).toBe("succeeded");
    },
  );
});
