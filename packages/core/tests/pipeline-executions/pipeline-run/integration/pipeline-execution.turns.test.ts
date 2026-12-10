import { beforeAll, describe, expect } from "bun:test";
import type { PipelineDocument } from "@scarn/sdk/contracts/pipeline-document";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { tasks } from "@/lib/db/schema";
import { buildAgentStepDefinitionPayload } from "tests/pipeline-definitions/pipeline-test-support";
import { serialTest, unwrapAsync } from "tests/utils";
import { createPipelineRunHarness } from "./pipeline-run-test-support";

/**
 * Pausing is opt-in for pipeline steps too. A step without turns ends its
 * visit when its agent hands over, and the run moves on; only a step with
 * turns can take a node `maxTurns` or `grantRequests`.
 */
describe("pipeline execution turns", () => {
  const harness = createPipelineRunHarness("pipeline-run-turns");
  let defaultModeKey: string | undefined;

  beforeAll(async () => {
    await harness.setUp();
    const { projectId, headers } = harness.requireSetup();
    const step = await unwrapAsync(
      harness.apiClient.api["step-definitions"].post(
        {
          ...buildAgentStepDefinitionPayload(projectId),
          resultSchemaJson: null,
        },
        { headers },
      ),
    );
    defaultModeKey = step.key;
  });

  const requireDefaultModeKey = () => {
    if (!defaultModeKey) {
      throw new Error("Expected setup to complete");
    }
    return defaultModeKey;
  };

  const taskRow = async (taskId: string) =>
    (await getDb().select().from(tasks).where(eq(tasks.id, taskId)))[0];

  const document = (
    stepKey: string,
    nodeMaxTurns?: number,
  ): PipelineDocument => ({
    schemaVersion: 1,
    key: harness.uniqueKey("turns"),
    start: { to: "answer" },
    nodes: {
      answer: {
        kind: "step",
        step: stepKey,
        ...(nodeMaxTurns === undefined ? {} : { maxTurns: nodeMaxTurns }),
        next: { routes: [{ to: "done" }] },
      },
      done: { kind: "succeed" },
    },
  });

  serialTest(
    "a default-mode step's hand-over succeeds its Task with { summary } and the run moves on",
    async () => {
      const started = await harness.startRun(document(requireDefaultModeKey()));
      const claimed = await harness.claimOne(started.workItemId);

      await unwrapAsync(
        harness.apiClient.api["task-runs"]({
          taskRunId: claimed.taskId,
        }).yields.post(
          {
            claimToken: claimed.claimToken,
            message: "Checkout goes through the cart service.",
          },
          { headers: harness.requireSetup().headers },
        ),
      );

      const taskRun = await harness.getTaskRun(claimed.taskId);
      expect(taskRun.status).toBe("succeeded");
      expect(await taskRow(taskRun.taskId)).toMatchObject({
        status: "succeeded",
        maxTurns: null,
        resultJson: { summary: "Checkout goes through the cart service." },
      });
      const run = await harness.getRun(started.executionId);
      expect(run.runStatus).toBe("succeeded");
      expect(harness.visitOf(run, "answer").status).toBe("succeeded");
    },
    30_000,
  );

  serialTest(
    "a node maxTurns on a step without turns is refused",
    async () => {
      const { projectId, headers } = harness.requireSetup();
      const refused = document(requireDefaultModeKey(), 3);
      const response = await harness.apiClient.api["pipeline-definitions"].post(
        {
          projectId,
          key: refused.key,
          name: "Node maxTurns",
          document: refused,
        },
        { headers },
      );

      expect(response.status).toBe(422);
      expect(response.error?.value).toMatchObject({
        code: "NODE_MAX_TURNS_NEEDS_TURNS",
      });
    },
    30_000,
  );

  serialTest(
    "a node maxTurns on a step with turns overrides its max",
    async () => {
      const started = await harness.startRun(
        document(harness.requireSetup().stepKey, 5),
      );
      const claimed = await harness.claimOne(started.workItemId);
      const { taskId } = await harness.getTaskRun(claimed.taskId);

      expect((await taskRow(taskId))?.maxTurns).toBe(5);
    },
    30_000,
  );

  serialTest(
    "a step with grantRequests and no turns is refused",
    async () => {
      const { projectId, headers } = harness.requireSetup();
      const response = await harness.apiClient.api["step-definitions"].post(
        { ...buildAgentStepDefinitionPayload(projectId), grantRequests: true },
        { headers },
      );

      expect(response.status).toBe(422);
      expect(response.error?.value).toMatchObject({
        code: "STEP_GRANT_REQUESTS_NEED_TURNS",
      });
    },
    30_000,
  );
});
