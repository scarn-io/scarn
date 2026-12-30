import { beforeAll, describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import { parseUuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { taskRuns } from "@/lib/db/schema";
import { systemTimeProvider } from "@/lib/time-provider";
import { serialTest, unwrapAsync } from "tests/utils";
import {
  createPipelineRunHarness,
  type Claim,
} from "tests/pipeline-executions/pipeline-run/integration/pipeline-run-test-support";
import { createHandOverHarness } from "tests/tasks/task/integration/hand-over-test-support";
import { fanOutMergeDocument } from "./task-run-base-branch-test-support";

const APP_URL = "https://app.test";

describe("task worker context: a pipeline step's run location", () => {
  const harness = createPipelineRunHarness("run-location", {
    appUrl: APP_URL,
  });

  beforeAll(async () => {
    await harness.setUp();
  });

  const contextOf = async (claimed: Claim) =>
    await unwrapAsync(
      harness.apiClient.api["task-runs"]({ taskRunId: claimed.taskId })[
        "worker-context"
      ].post(
        { claimToken: claimed.claimToken },
        { headers: harness.requireSetup().headers },
      ),
    );

  serialTest(
    "points at the pipeline run and node, the same node for every lane",
    async () => {
      const { stepKey } = harness.requireSetup();
      const { executionId, workItemId } = await harness.startRun(
        fanOutMergeDocument(stepKey),
      );

      const entry = await harness.claimOne(workItemId);
      const entryContext = await contextOf(entry);
      const [entryRow] = await getDb()
        .select({ taskId: taskRuns.taskId })
        .from(taskRuns)
        .where(eq(taskRuns.id, entry.taskId));
      const { projectPath } = entryContext;
      expect(projectPath).not.toBeNull();
      if (!entryRow) throw new Error("Expected the claimed run's row");
      expect(entryContext.run).toEqual({
        taskId: parseUuidV7(entryRow.taskId),
        pipelineRunId: executionId,
        nodeId: "entry",
        taskRunUrl: `${APP_URL}/${String(projectPath)}/runs/${executionId}?step=entry`,
      });

      await harness.complete(entry, "succeeded", { items: ["a", "b"] });
      const lanes = await harness.claim(workItemId, { batchSize: 2 });
      expect(lanes).toHaveLength(2);
      const laneRuns = [];
      for (const lane of lanes) laneRuns.push((await contextOf(lane)).run);
      expect(new Set(laneRuns.map((lane) => lane.taskId)).size).toBe(2);
      for (const lane of laneRuns) {
        expect(lane).toMatchObject({
          pipelineRunId: executionId,
          nodeId: "lane",
          taskRunUrl: `${APP_URL}/${String(projectPath)}/runs/${executionId}?step=lane`,
        });
      }
    },
  );
});

describe("task worker context: a standalone Task's run location", () => {
  const h = createHandOverHarness({
    timeProvider: systemTimeProvider,
    objectStore: null,
    appUrl: APP_URL,
  });

  const latestRunId = async (taskId: Parameters<typeof h.taskRoutes>[0]) => {
    const runs = await unwrapAsync(
      h.taskRoutes(taskId).runs.get({ headers: h.requireSetup().headers }),
    );
    const latest = runs.at(-1);
    if (!latest) throw new Error("Expected a run");
    return latest.id;
  };

  serialTest("a retry keeps the Task's link", async () => {
    const { headers } = h.requireSetup();
    const workItemId = await h.seedItem();
    const { taskId, taskRunId } = await h.startTask(workItemId);
    const claimToken = await h.claim(workItemId, taskRunId);
    const first = await h.workerContext(taskRunId, claimToken);
    expect(first.task.id).toBe(taskRunId);
    expect(first.run).toEqual({
      taskId,
      pipelineRunId: null,
      nodeId: null,
      taskRunUrl: `${APP_URL}/${String(first.projectPath)}/runs/tasks/${taskId}`,
    });

    await h.completeRun(taskRunId, claimToken, {
      status: "failed",
      errorJson: { name: "Scarn.StepFailed", message: "failed" },
    });
    await unwrapAsync(
      h
        .taskRoutes(taskId)
        .retry.post({ expectedLatestRunId: taskRunId }, { headers }),
    );
    const retryId = await latestRunId(taskId);
    expect(retryId).not.toBe(taskRunId);
    const retried = await h.workerContext(
      retryId,
      await h.claim(workItemId, retryId),
    );
    expect(retried.run).toEqual(first.run);
  });

  serialTest("a continuation keeps the Task's link", async () => {
    const { headers } = h.requireSetup();
    const { workItemId, taskId, taskRunId, conversationId } =
      await h.handedOver();
    await unwrapAsync(
      h
        .conversationRoutes(conversationId)
        .messages.post({ body: "v2." }, { headers }),
    );
    const nextId = await latestRunId(taskId);
    expect(nextId).not.toBe(taskRunId);
    const context = await h.workerContext(
      nextId,
      await h.claim(workItemId, nextId),
    );
    expect(context.run.taskId).toBe(taskId);
    expect(context.run.taskRunUrl).toBe(
      `${APP_URL}/${String(context.projectPath)}/runs/tasks/${taskId}`,
    );
  });
});

describe("task worker context: run location without an app URL", () => {
  const h = createHandOverHarness({
    timeProvider: systemTimeProvider,
    objectStore: null,
    appUrl: null,
  });

  serialTest("has the ids and no link", async () => {
    const workItemId = await h.seedItem();
    const { taskId, taskRunId } = await h.startTask(workItemId);
    const context = await h.workerContext(
      taskRunId,
      await h.claim(workItemId, taskRunId),
    );
    expect(context.projectPath).not.toBeNull();
    expect(context.run).toEqual({
      taskId,
      pipelineRunId: null,
      nodeId: null,
      taskRunUrl: null,
    });
  });
});
