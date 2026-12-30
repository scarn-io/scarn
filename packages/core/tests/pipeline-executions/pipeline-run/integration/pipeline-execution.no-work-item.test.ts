import { beforeAll, describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import type { PipelineDocument } from "@scarn/shared-core/pipelines";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { tasks } from "@/lib/db/schema";
import { createPipelineRun } from "@/pipeline-executions/pipeline-run/application/create-pipeline-run";
import { REPO_WRITE_GRANT } from "@/tasks/task/domain/grants";
import { type Grant } from "@/tasks/task/contracts/grants";
import { serialTest, unwrapAsync } from "tests/utils";
import {
  buildAgentStepDefinitionPayload,
  createPipelineFromDocument,
} from "tests/pipeline-definitions/pipeline-test-support";
import { membershipsOf } from "tests/tasks/task/integration/concurrency-group-test-support";
import {
  createPipelineRunHarness,
  type Claim,
} from "./pipeline-run-test-support";

/**
 * Step Tasks of a run with no work item: they're owned by the run, a
 * per-work-item concurrency group is keyed by the run instead, a Task that
 * waited for a place starts from its visit's upstream branch, and only a
 * step's `project` grants apply.
 */
describe("pipeline step Tasks with no work item", () => {
  const harness = createPipelineRunHarness("pipeline-no-work-item");

  beforeAll(async () => {
    await harness.setUp();
  });

  const createStep = async (extra: {
    concurrency?: { max: number; waiting: number; per?: "project" } | null;
    grants?: Grant[];
  }) => {
    const { projectId, headers } = harness.requireSetup();
    const created = await unwrapAsync(
      harness.apiClient.api["step-definitions"].post(
        { ...buildAgentStepDefinitionPayload(projectId), ...extra },
        { headers },
      ),
    );
    return { id: parseUuidV7(created.id), key: created.key };
  };

  const singleStep = (stepKey: string): PipelineDocument => ({
    schemaVersion: 1,
    key: harness.uniqueKey("no-work-item"),
    start: { to: "limited" },
    nodes: {
      limited: {
        kind: "step",
        step: stepKey,
        next: { routes: [{ to: "done" }] },
      },
      done: { kind: "succeed" },
    },
  });

  const startWithoutWorkItem = async (document: PipelineDocument) => {
    const { projectId, userId, headers } = harness.requireSetup();
    const definition = await createPipelineFromDocument(
      harness.apiClient,
      headers,
      projectId,
      document,
    );
    const started = await createPipelineRun(
      {
        projectId,
        pipeline: parseUuidV7(definition.id),
        workItemId: null,
        input: {},
        startedBy: "actor",
      },
      {
        ...harness.appContext,
        userAuthz: harness.appContext.createUserAuthorizationService(userId),
      },
    );
    if (!started.ok) {
      throw started.error;
    }
    return started.value;
  };

  const tasksOfRun = async (runId: UuidV7) =>
    await getDb()
      .select({
        id: tasks.id,
        status: tasks.status,
        workItemId: tasks.workItemId,
        grants: tasks.grants,
      })
      .from(tasks)
      .where(eq(tasks.pipelineRunId, runId));

  const onlyTaskOf = async (runId: UuidV7) => {
    const [task, ...rest] = await tasksOfRun(runId);
    if (!task || rest.length > 0) {
      throw new Error(`Expected one Task on run ${runId}`);
    }
    return task;
  };

  /** Claims every queued run in the project; this file's runs have no work item. */
  const claimAll = async (): Promise<Claim[]> => {
    const { projectId, headers } = harness.requireSetup();
    const claims = await unwrapAsync(
      harness.apiClient.api["task-runs"].claims.post(
        {
          projectId,
          workerId: `no-work-item-${crypto.randomUUID()}`,
          batchSize: 10,
          leaseDurationSeconds: 30,
        },
        { headers },
      ),
    );
    return claims.map((item) => ({
      taskId: item.task.id,
      claimToken: item.claimToken,
    }));
  };

  serialTest(
    "a step's per-work-item group is keyed by the run, one instance per run",
    async () => {
      const step = await createStep({ concurrency: { max: 1, waiting: 0 } });

      const first = await startWithoutWorkItem(singleStep(step.key));
      const second = await startWithoutWorkItem(singleStep(step.key));

      for (const run of [first, second]) {
        const task = await onlyTaskOf(run.id);
        expect(task).toMatchObject({ status: "queued", workItemId: null });
        expect(await membershipsOf(task.id)).toEqual([
          { kind: "step", name: step.key, per: "workItem", scope: run.id },
        ]);
      }
    },
  );

  serialTest(
    "a visit that waited for a place starts from its upstream work branch",
    async () => {
      const step = await createStep({
        concurrency: { max: 1, waiting: 1, per: "project" },
      });
      for (const stale of await claimAll()) {
        await harness.complete(stale, "succeeded");
      }
      const holderRun = await startWithoutWorkItem(singleStep(step.key));
      const holderTask = await onlyTaskOf(holderRun.id);
      const waitingRun = await startWithoutWorkItem({
        schemaVersion: 1,
        key: harness.uniqueKey("no-work-item-branch"),
        start: { to: "first" },
        nodes: {
          first: {
            kind: "step",
            step: harness.requireSetup().stepKey,
            next: { routes: [{ to: "limited" }] },
          },
          limited: {
            kind: "step",
            step: step.key,
            next: { routes: [{ to: "done" }] },
          },
          done: { kind: "succeed" },
        },
      });

      const claims = await claimAll();
      const holderVisit = harness.visitOf(
        await harness.getRun(holderRun.id),
        "limited",
      );
      const holding = claims.find((each) =>
        holderVisit.tasks.some((task) => task.taskId === each.taskId),
      );
      const first = claims.find((each) => each !== holding);
      if (!holding || !first || claims.length !== 2) {
        throw new Error("Expected the holder's run and the first visit's run");
      }
      await unwrapAsync(
        harness.apiClient.api["task-runs"]({
          taskRunId: first.taskId,
        }).completions.post(
          {
            claimToken: first.claimToken,
            status: "succeeded",
            resultJson: { status: "completed" },
            errorJson: null,
            workBranch: "scarn/first-1",
          },
          { headers: harness.requireSetup().headers },
        ),
      );
      const waiting = harness.visitOf(
        await harness.getRun(waitingRun.id),
        "limited",
      );
      expect(waiting).toMatchObject({ status: "active", tasks: [] });
      const waitingTask = (await tasksOfRun(waitingRun.id)).find(
        (task) => task.id !== holderTask.id && task.status !== "succeeded",
      );
      expect(waitingTask?.status).toBe("waiting_for_concurrency_slot");

      await harness.complete(holding, "succeeded");

      const [promoted] = await claimAll();
      if (!promoted) {
        throw new Error("Expected the promoted visit's run");
      }
      expect(
        await harness.getTaskRun(parseUuidV7(promoted.taskId)),
      ).toMatchObject({ turn: 1, attempt: 1, baseBranch: "scarn/first-1" });
    },
  );

  serialTest(
    "a step with self grants starts and gets only its project grants and the repo grant",
    async () => {
      const readProject: Grant = {
        resource: "workItem",
        action: "read",
        scope: "project",
      };
      const step = await createStep({
        grants: [
          { resource: "workItem", action: "update", scope: "self" },
          {
            resource: "workItem",
            action: "create",
            scope: "children",
            labels: ["a"],
          },
          readProject,
        ],
      });

      const run = await startWithoutWorkItem(singleStep(step.key));

      expect(run.runStatus).toBe("active");
      expect(await onlyTaskOf(run.id)).toMatchObject({
        status: "queued",
        workItemId: null,
        grants: [readProject, REPO_WRITE_GRANT],
      });
    },
  );
});
