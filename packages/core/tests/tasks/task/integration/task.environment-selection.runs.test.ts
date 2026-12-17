import { describe, expect, mock } from "bun:test";
import type { Logger } from "@scarn/observability/logging";
import { parseUuidV7 } from "@/common/contracts/uuid-v7";
import { loadTaskRunFacts } from "@/tasks/task/infra/drizzle-task-run-facts";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { tasks } from "@/lib/db/schema";
import { concurrentTest, unwrapAsync } from "tests/utils";
import {
  fromStep,
  useEnvironmentSelectionProject,
} from "./task-environment-selection-test-support";

const storedDatadogExtra = {
  schemaVersion: 1,
  extraConnectors: [
    {
      connectorId: "datadog",
      vars: { DD_API_KEY: { secret: "DATADOG_STAGING_KEY" } },
    },
  ],
};

describe("runs of a Task with an environment selection", () => {
  const {
    publish,
    putStep,
    postTask,
    getTask,
    claim,
    workerContext,
    requestSecrets,
    runsOf,
    runOf,
    context,
  } = useEnvironmentSelectionProject("selection-runs");

  const startClaimed = async (
    environment: Parameters<typeof postTask>[1],
    source: Parameters<typeof postTask>[0] = { prompt: "Look around" },
  ) => {
    const { task, run } = await unwrapAsync(postTask(source, environment));
    if (!run || task.workItemId === null) throw new Error("Expected a run");
    const claimToken = await claim(task.workItemId, run.id);
    await unwrapAsync(workerContext(run.id, claimToken));
    return { task, run, claimToken };
  };

  const fail = async (taskRunId: string, claimToken: string) => {
    const { apiClient, owner } = context();
    await unwrapAsync(
      apiClient.api["task-runs"]({ taskRunId }).completions.post(
        {
          claimToken,
          status: "failed",
          resultJson: null,
          errorJson: { name: "MergeConflict", message: "rebase failed" },
        },
        { headers: owner.authHeaders },
      ),
    );
  };

  describe("a Task stored with extra connectors", () => {
    concurrentTest(
      "runs without them and can't fetch their secrets",
      async () => {
        const { task, run } = await unwrapAsync(
          postTask({ prompt: "Look around" }),
        );
        if (!run || task.workItemId === null) throw new Error("Expected a run");
        await getDb()
          .update(tasks)
          .set({ environmentSelectionJson: storedDatadogExtra })
          .where(eq(tasks.id, task.id));
        const claimToken = await claim(task.workItemId, run.id);
        const workerContextBody = await unwrapAsync(
          workerContext(run.id, claimToken),
        );
        expect(workerContextBody.runtime).not.toHaveProperty("extraConnectors");
        const { error } = await requestSecrets(run.id, claimToken, [
          "DATADOG_STAGING_KEY",
        ]);
        expect(error?.status).toBe(403);
        expect(error?.value).toMatchObject({ code: "SECRET_NOT_REFERENCED" });

        const warn = mock();
        await loadTaskRunFacts(getDb(), parseUuidV7(task.id), {
          warn,
        } as unknown as Logger);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(String(warn.mock.calls[0]?.[1])).toContain(
          'import { datadog } from "@scarn/sdk/connectors"',
        );
      },
    );
  });

  describe("continuations", () => {
    concurrentTest("a manual retry keeps the derived config", async () => {
      const name = await publish();
      const { task, run, claimToken } = await startClaimed({ name });
      await fail(run.id, claimToken);
      const { apiClient, owner } = context();
      const retried = await unwrapAsync(
        apiClient.api
          .tasks({ taskId: task.id })
          .retry.post(
            { expectedLatestRunId: run.id },
            { headers: owner.authHeaders },
          ),
      );
      const after = await getTask(task.id);
      expect(after.taskExecutionConfigId).toBe(task.taskExecutionConfigId);
      const retryRun = (await runsOf(task.id)).find(
        (each) => each.id === retried.taskRunId,
      );
      if (!retryRun || task.workItemId === null) {
        throw new Error("Expected the retry run");
      }
      expect((await runOf(retryRun.id)).taskExecutionConfigId).toBe(
        task.taskExecutionConfigId,
      );
      const retryContext = await unwrapAsync(
        workerContext(retryRun.id, await claim(task.workItemId, retryRun.id)),
      );
      expect(retryContext.runtime.environment).toMatchObject({
        kind: "named",
        name,
      });
    });

    concurrentTest(
      "an automatic retry runs on the derived config",
      async () => {
        const name = await publish();
        const step = await putStep({
          errors: ["MergeConflict"],
          retry: [{ on: ["MergeConflict"], maxAttempts: 2 }],
        });
        const { task, run, claimToken } = await startClaimed(
          { name },
          fromStep(step),
        );
        await fail(run.id, claimToken);
        const runs = await runsOf(task.id);
        expect(runs.map((each) => [each.turn, each.attempt])).toEqual([
          [1, 1],
          [1, 2],
        ]);
        const latest = runs[1];
        if (!latest) throw new Error("Expected a second run");
        expect((await runOf(latest.id)).taskExecutionConfigId).toBe(
          task.taskExecutionConfigId,
        );
      },
    );

    concurrentTest(
      "a reply's continuation runs on the derived config",
      async () => {
        const name = await publish();
        const { task, run, claimToken } = await startClaimed({ name });
        // A prompt Task ends on hand-over; this one pauses, as a turns Task.
        await getDb()
          .update(tasks)
          .set({ maxTurns: 2 })
          .where(eq(tasks.id, task.id));
        const { apiClient, owner } = context();
        await unwrapAsync(
          apiClient.api["task-runs"]({ taskRunId: run.id }).yields.post(
            { claimToken, message: "Which one?" },
            { headers: owner.authHeaders },
          ),
        );
        const conversationId = (await getTask(task.id)).conversationId;
        if (!conversationId) throw new Error("Expected a conversation");
        await unwrapAsync(
          apiClient.api
            .conversations({ conversationId })
            .messages.post(
              { body: "The first." },
              { headers: owner.authHeaders },
            ),
        );
        const runs = await runsOf(task.id);
        expect(runs.map((each) => [each.turn, each.attempt])).toEqual([
          [1, 1],
          [2, 1],
        ]);
        const latest = runs[1];
        if (!latest) throw new Error("Expected a second run");
        expect((await runOf(latest.id)).taskExecutionConfigId).toBe(
          task.taskExecutionConfigId,
        );
      },
    );
  });
});
