import { beforeAll, describe, expect } from "bun:test";
import { serialTest } from "tests/utils";
import { chainedPipelineDocument } from "tests/pipeline-definitions/pipeline-test-support";
import { createPipelineRunHarness } from "./pipeline-run-test-support";

describe("pipeline execution failure handling", () => {
  const harness = createPipelineRunHarness("pipeline-run-failure-handling");

  beforeAll(async () => {
    await harness.setUp();
  });

  const chain = (...nodeIds: string[]) =>
    chainedPipelineDocument(
      harness.uniqueKey("failure"),
      nodeIds.map((nodeId) => ({
        nodeId,
        stepKey: harness.requireSetup().stepKey,
      })),
    );

  serialTest("a failed step with no retry or catch fails the run", async () => {
    const { executionId, workItemId } = await harness.startRun(chain("only"));

    const only = await harness.claimOne(workItemId);
    await harness.complete(only, "failed", null, { message: "boom" });

    const failed = await harness.getRun(executionId);
    expect(failed).toMatchObject({
      runStatus: "failed",
      status: "failed",
      endNodeId: null,
      error: { name: "Scarn.StepFailed", message: "boom" },
    });
    expect(harness.visitOf(failed, "only")).toMatchObject({
      status: "failed",
      error: { name: "Scarn.StepFailed" },
    });
  });

  serialTest(
    "a retried step queues a second attempt that continues the first",
    async () => {
      const { stepKey } = harness.requireSetup();
      const { executionId, workItemId } = await harness.startRun({
        schemaVersion: 1,
        key: harness.uniqueKey("retry"),
        start: { to: "flaky" },
        nodes: {
          flaky: {
            kind: "step",
            step: stepKey,
            retry: [{ on: ["Scarn.StepFailed"], maxAttempts: 2 }],
            next: {
              routes: [{ to: "done" }],
            },
          },
          done: { kind: "succeed" },
        },
      });

      const firstAttempt = await harness.claimOne(workItemId);
      await harness.complete(firstAttempt, "failed", null, {
        message: "flaked",
      });

      const retrying = await harness.getRun(executionId);
      const visit = harness.visitOf(retrying, "flaky");
      expect(retrying.runStatus).toBe("active");
      expect(visit.status).toBe("active");
      expect(visit.tasks.map((task) => task.attemptNumber)).toEqual([1, 2]);
      const secondTaskId = visit.tasks[1]?.taskId;
      if (!secondTaskId) {
        throw new Error("Expected a second attempt");
      }
      expect((await harness.getTaskRun(secondTaskId)).previousTaskRunId).toBe(
        firstAttempt.taskId,
      );

      const secondAttempt = await harness.claimOne(workItemId);
      expect(secondAttempt.taskId).toBe(secondTaskId);
      await harness.complete(secondAttempt, "succeeded");
      expect((await harness.getRun(executionId)).runStatus).toBe("succeeded");
    },
  );

  serialTest("a retry that runs out of attempts fails the run", async () => {
    const { stepKey } = harness.requireSetup();
    const { executionId, workItemId } = await harness.startRun({
      schemaVersion: 1,
      key: harness.uniqueKey("retry-exhausted"),
      start: { to: "flaky" },
      nodes: {
        flaky: {
          kind: "step",
          step: stepKey,
          retry: [{ on: ["Scarn.StepFailed"], maxAttempts: 2 }],
          next: {
            routes: [{ to: "done" }],
          },
        },
        done: { kind: "succeed" },
      },
    });

    await harness.complete(await harness.claimOne(workItemId), "failed");
    await harness.complete(await harness.claimOne(workItemId), "failed");

    const failed = await harness.getRun(executionId);
    expect(failed.runStatus).toBe("failed");
    expect(harness.visitOf(failed, "flaky").tasks).toHaveLength(2);
  });

  serialTest(
    "a caught error moves the run to the catch target with the error as input",
    async () => {
      const { stepKey } = harness.requireSetup();
      const { executionId, workItemId } = await harness.startRun({
        schemaVersion: 1,
        key: harness.uniqueKey("catch"),
        start: { to: "risky" },
        nodes: {
          risky: {
            kind: "step",
            step: stepKey,
            catch: [
              {
                on: ["Scarn.All"],
                to: "recover",
                args: { reason: "error.message" },
              },
            ],
            next: {
              routes: [{ to: "done" }],
            },
          },
          recover: {
            kind: "step",
            step: stepKey,
            next: {
              routes: [{ to: "done" }],
            },
          },
          done: { kind: "succeed" },
        },
      });

      await harness.complete(
        await harness.claimOne(workItemId),
        "failed",
        null,
        { message: "risky broke" },
      );

      const recovering = await harness.getRun(executionId);
      expect(recovering.runStatus).toBe("active");
      expect(harness.visitOf(recovering, "recover")).toMatchObject({
        status: "active",
        transition: { kind: "catch", index: 0 },
        input: { reason: "risky broke" },
      });

      await harness.complete(await harness.claimOne(workItemId), "succeeded");
      expect(await harness.getRun(executionId)).toMatchObject({
        runStatus: "succeeded",
        endNodeId: "done",
      });
    },
  );

  serialTest("a fail node ends the run with its named error", async () => {
    const { stepKey } = harness.requireSetup();
    const { executionId, workItemId } = await harness.startRun({
      schemaVersion: 1,
      key: harness.uniqueKey("fail-node"),
      start: { to: "check" },
      nodes: {
        check: {
          kind: "step",
          step: stepKey,
          next: {
            routes: [
              {
                when: { path: "result.ok", op: "equal", value: true },
                to: "done",
              },
            ],
            otherwise: { to: "rejected" },
          },
        },
        done: { kind: "succeed" },
        rejected: { kind: "fail", error: "CheckRejected" },
      },
    });

    await harness.complete(await harness.claimOne(workItemId), "succeeded", {
      ok: false,
    });

    expect(await harness.getRun(executionId)).toMatchObject({
      runStatus: "failed",
      endNodeId: "rejected",
      error: { name: "CheckRejected" },
    });
  });
});
