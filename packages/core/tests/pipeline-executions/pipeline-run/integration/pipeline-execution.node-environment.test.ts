import { beforeAll, describe, expect } from "bun:test";
import { and, eq } from "drizzle-orm";
import type { PipelineDocument } from "@scarn/sdk/contracts/pipeline-document";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import {
  nodeVisits,
  taskExecutionConfigs,
  taskRuns,
  tasks,
} from "@/lib/db/schema";
import { concurrentTest, unwrapAsync } from "tests/utils";
import { seedWorkItem } from "tests/lib/db/seed-task-prerequisites";
import { environmentContent } from "tests/pipeline-definitions/environment/integration/environment-test-support";
import { createPipelineFromDocument } from "tests/pipeline-definitions/pipeline-test-support";
import {
  expect422,
  fromStep,
  useEnvironmentSelectionProject,
} from "tests/tasks/task/integration/task-environment-selection-test-support";

type NodeEnvironment = { name: string; inputs?: Record<string, string> };

const INPUTS_SCHEMA = {
  type: "object",
  properties: {
    appUrl: { type: "string", format: "uri" },
    locale: { type: "string", enum: ["en", "fr"], default: "en" },
  },
  required: ["appUrl", "locale"],
  additionalProperties: false,
};

describe("a pipeline node's environment", () => {
  const {
    publish,
    putStep,
    postTask,
    configOf,
    claim,
    workerContext,
    context,
  } = useEnvironmentSelectionProject("node-environment-run");
  let stepEnvironment: string;
  let withInputs: string;

  beforeAll(async () => {
    stepEnvironment = await publish();
    withInputs = await publish(
      environmentContent({ inputsSchemaJson: INPUTS_SCHEMA }),
    );
  });

  /** A pipeline running `stepKey` once per entry of `environments`, in order. */
  const startRun = async (
    stepKey: string,
    environments: ReadonlyArray<NodeEnvironment | undefined>,
  ) => {
    const { apiClient, owner, projectId } = context();
    const nodes: PipelineDocument["nodes"] = { done: { kind: "succeed" } };
    environments.forEach((environment, index) => {
      nodes[`node-${String(index)}`] = {
        kind: "step",
        step: stepKey,
        next: {
          routes: [
            {
              to:
                index + 1 < environments.length
                  ? `node-${String(index + 1)}`
                  : "done",
            },
          ],
        },
        ...(environment === undefined ? {} : { environment }),
      };
    });
    const definition = await createPipelineFromDocument(
      apiClient,
      owner.authHeaders,
      projectId,
      {
        schemaVersion: 1,
        key: `node-env-${crypto.randomUUID()}`,
        start: { to: "node-0" },
        nodes,
      },
    );
    const workItemId = await seedWorkItem(projectId);
    const execution = await unwrapAsync(
      apiClient.api["pipeline-executions"].post(
        {
          projectId,
          workItemId: parseUuidV7(workItemId),
          pipelineDefinitionId: parseUuidV7(definition.id),
        },
        { headers: owner.authHeaders },
      ),
    );
    return { runId: parseUuidV7(execution.id), workItemId };
  };

  const nodeTask = async (runId: UuidV7, nodeId: string) => {
    const [row] = await getDb()
      .select({
        taskId: tasks.id,
        configId: tasks.taskExecutionConfigId,
        runId: taskRuns.id,
      })
      .from(nodeVisits)
      .innerJoin(tasks, eq(tasks.id, nodeVisits.taskId))
      .innerJoin(taskRuns, eq(taskRuns.taskId, tasks.id))
      .where(
        and(eq(nodeVisits.pipelineRunId, runId), eq(nodeVisits.nodeId, nodeId)),
      );
    if (!row) throw new Error(`Expected a Task for node ${nodeId}`);
    return row;
  };

  const hashOf = async (id: string | null) => {
    if (id === null) return null;
    const [row] = await getDb()
      .select({ hash: taskExecutionConfigs.contentHash })
      .from(taskExecutionConfigs)
      .where(eq(taskExecutionConfigs.id, id));
    return row?.hash ?? null;
  };

  const stepWithBindings = () =>
    putStep({
      environment: {
        kind: "named",
        name: withInputs,
        inputs: { appUrl: "https://step.example.test", locale: "fr" },
      },
      repo: { mode: "readOnly" },
    });

  concurrentTest(
    "runs the node's Task in the node's environment with only the node's bindings",
    async () => {
      const step = await stepWithBindings();
      const { runId, workItemId } = await startRun(step.key, [
        { name: withInputs, inputs: { appUrl: "https://node.example.test" } },
      ]);

      const task = await nodeTask(runId, "node-0");
      const config = await configOf(task.configId);
      expect(config).toMatchObject({ git: { mode: "readOnly" } });
      expect(config?.environment).toEqual({
        kind: "named",
        name: withInputs,
        inputs: { appUrl: "https://node.example.test" },
      });

      const started = await workerContext(
        task.runId,
        await claim(workItemId, task.runId),
      );
      expect(started.data?.runtime.environment).toMatchObject({
        kind: "named",
        name: withInputs,
        inputs: { appUrl: "https://node.example.test" },
      });
    },
  );

  concurrentTest(
    "a node without an environment keeps the step's config",
    async () => {
      const step = await stepWithBindings();
      const { runId } = await startRun(step.key, [undefined]);

      const task = await nodeTask(runId, "node-0");
      const stepTask = await unwrapAsync(postTask(fromStep(step)));
      expect(task.configId).toBe(stepTask.task.taskExecutionConfigId);
      expect(await hashOf(task.configId)).toBe(
        await hashOf(stepTask.task.taskExecutionConfigId),
      );
    },
  );

  concurrentTest(
    "a node environment with no bindings hashes as a Task override to it",
    async () => {
      const nodeEnvironment = await publish();
      const step = await putStep({
        environment: { kind: "named", name: stepEnvironment },
      });
      const { runId } = await startRun(step.key, [
        { name: nodeEnvironment, inputs: {} },
      ]);

      const task = await nodeTask(runId, "node-0");
      const overridden = await unwrapAsync(
        postTask(fromStep(step), { name: nodeEnvironment }),
      );
      expect(task.configId).toBe(overridden.task.taskExecutionConfigId);
      expect((await configOf(task.configId))?.environment).toEqual({
        kind: "named",
        name: nodeEnvironment,
      });
    },
  );

  concurrentTest(
    "a second visit of the same step with another node environment gets its own config",
    async () => {
      const step = await putStep({
        environment: { kind: "named", name: stepEnvironment },
      });
      const { runId, workItemId } = await startRun(step.key, [
        { name: withInputs, inputs: { appUrl: "https://one.example.test" } },
        { name: withInputs, inputs: { appUrl: "https://two.example.test" } },
      ]);
      const first = await nodeTask(runId, "node-0");
      const { apiClient, owner } = context();
      await unwrapAsync(
        apiClient.api["task-runs"]({ taskRunId: first.runId }).completions.post(
          {
            claimToken: await claim(workItemId, first.runId),
            status: "succeeded",
            resultJson: { status: "completed" },
            errorJson: null,
          },
          { headers: owner.authHeaders },
        ),
      );

      const second = await nodeTask(runId, "node-1");
      expect(second.configId).not.toBe(first.configId);
      expect((await configOf(first.configId))?.environment).toMatchObject({
        inputs: { appUrl: "https://one.example.test" },
      });
      expect((await configOf(second.configId))?.environment).toMatchObject({
        inputs: { appUrl: "https://two.example.test" },
      });
    },
  );

  concurrentTest(
    "a Task override to an environment with a required input is a 422 ENVIRONMENT_INPUT_MISSING",
    async () => {
      const step = await stepWithBindings();
      expect422(
        await postTask(fromStep(step), { name: withInputs }),
        "ENVIRONMENT_INPUT_MISSING",
      );
      expect422(
        await postTask({ prompt: "Look around" }, { name: withInputs }),
        "ENVIRONMENT_INPUT_MISSING",
      );
    },
  );
});
