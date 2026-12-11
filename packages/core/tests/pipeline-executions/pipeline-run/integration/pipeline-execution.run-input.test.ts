import { beforeAll, describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import type { PipelineDocument } from "@scarn/sdk/contracts/pipeline-document";
import type { AnyJsonObject } from "@scarn/core/common/contracts/json";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { serialTest } from "tests/utils";
import { createPipelineFromDocument } from "tests/pipeline-definitions/pipeline-test-support";
import { createTestWorkItem } from "tests/tasks/task-run/integration/task-run-test-support";
import { getDb } from "@/lib/db";
import { pipelineRuns, tasks } from "@/lib/db/schema";
import { createPipelineRun } from "@/pipeline-executions/pipeline-run/application/create-pipeline-run";
import { createPipelineRunHarness } from "./pipeline-run-test-support";

describe("pipeline run input", () => {
  const harness = createPipelineRunHarness("pipeline-run-input");

  beforeAll(async () => {
    await harness.setUp();
  });

  const document = (): PipelineDocument => ({
    schemaVersion: 1,
    key: harness.uniqueKey("run-input"),
    inputSchema: {
      type: "object",
      properties: { company: { type: "string" }, limit: { type: "integer" } },
      required: ["company"],
      additionalProperties: false,
    },
    start: {
      to: "first",
      args: { company: "run.input.company", limit: "run.input.limit" },
    },
    nodes: {
      first: {
        kind: "step",
        step: harness.requireSetup().stepKey,
        next: { routes: [{ to: "done" }] },
      },
      done: { kind: "succeed" },
    },
  });

  const publish = async (pipeline: PipelineDocument) => {
    const { projectId, headers } = harness.requireSetup();
    const definition = await createPipelineFromDocument(
      harness.apiClient,
      headers,
      projectId,
      pipeline,
    );
    return parseUuidV7(definition.id);
  };

  const start = (
    pipeline: UuidV7,
    workItemId: UuidV7 | null,
    input: AnyJsonObject,
  ) => {
    const { projectId, userId } = harness.requireSetup();
    return createPipelineRun(
      { projectId, pipeline, workItemId, input, startedBy: "actor" },
      {
        ...harness.appContext,
        userAuthz: harness.appContext.createUserAuthorizationService(userId),
      },
    );
  };

  serialTest(
    "a run with no work item starts with its input bound into the first step",
    async () => {
      const pipeline = await publish(document());
      const started = await start(pipeline, null, {
        company: "Initech",
        limit: 3,
      });
      if (!started.ok) {
        throw started.error;
      }
      expect(started.value).toMatchObject({
        workItemId: null,
        runStatus: "active",
      });
      const first = harness.visitOf(started.value, "first");
      expect(first.input).toEqual({ company: "Initech", limit: 3 });
      expect(
        await getDb()
          .select({
            workItemId: tasks.workItemId,
            pipelineRunId: tasks.pipelineRunId,
          })
          .from(tasks)
          .where(eq(tasks.pipelineRunId, started.value.id)),
      ).toEqual([{ workItemId: null, pipelineRunId: started.value.id }]);

      const again = await start(pipeline, null, { company: "Initech" });
      expect(again.ok).toBe(true);
    },
  );

  serialTest(
    "input that doesn't fit the inputSchema is rejected and nothing is created",
    async () => {
      const pipeline = await publish(document());
      const cases: AnyJsonObject[] = [
        {},
        { company: 7 },
        { company: "Initech", extra: true },
      ];
      for (const input of cases) {
        const result = await start(pipeline, null, input);
        expect(result.ok).toBe(false);
        expect(result.ok ? null : result.error).toMatchObject({
          code: "PIPELINE_RUN_INPUT_INVALID",
          status: 422,
        });
      }
      expect(
        await getDb()
          .select({ id: pipelineRuns.id })
          .from(pipelineRuns)
          .where(eq(pipelineRuns.pipelineGraphId, pipeline)),
      ).toEqual([]);
    },
  );

  serialTest("a pipeline with no inputSchema takes no input", async () => {
    const { stepKey } = harness.requireSetup();
    const pipeline = await publish({
      schemaVersion: 1,
      key: harness.uniqueKey("no-input"),
      start: { to: "first" },
      nodes: {
        first: {
          kind: "step",
          step: stepKey,
          next: { routes: [{ to: "done" }] },
        },
        done: { kind: "succeed" },
      },
    });
    const rejected = await start(pipeline, null, { company: "Initech" });
    expect(rejected.ok ? null : rejected.error).toMatchObject({
      code: "PIPELINE_RUN_INPUT_INVALID",
    });
    expect((await start(pipeline, null, {})).ok).toBe(true);
  });

  serialTest(
    "POST /pipeline-executions starts a run with no work item and rejects input that doesn't fit",
    async () => {
      const { projectId, headers } = harness.requireSetup();
      const pipelineDefinitionId = await publish(document());
      const post = (body: Record<string, unknown>) =>
        harness.apiClient.api["pipeline-executions"].post(
          { projectId, pipelineDefinitionId, ...body },
          { headers },
        );

      const started = await post({ input: { company: "Initech" } });
      expect(started.error).toBeNull();
      expect(started.data).toMatchObject({
        workItemId: null,
        runStatus: "active",
      });

      const rejected = await post({ input: { company: 7 } });
      expect(rejected.status).toBe(422);
      expect(rejected.error?.value).toMatchObject({
        code: "PIPELINE_RUN_INPUT_INVALID",
      });

      const missing = await post({});
      expect(missing.status).toBe(422);
      expect(missing.error?.value).toMatchObject({
        code: "PIPELINE_RUN_INPUT_INVALID",
      });
    },
  );

  serialTest(
    "a run on a work item binds its input and keeps one open run per work item",
    async () => {
      const { projectId, headers } = harness.requireSetup();
      const pipeline = await publish(document());
      const workItem = await createTestWorkItem(
        harness.apiClient,
        headers,
        projectId,
        "run-input",
      );
      const workItemId = parseUuidV7(workItem.id);
      const started = await start(pipeline, workItemId, {
        company: workItem.title,
      });
      if (!started.ok) {
        throw started.error;
      }
      expect(started.value.workItemId).toBe(workItemId);
      expect(harness.visitOf(started.value, "first").input).toEqual({
        company: workItem.title,
      });

      const second = await start(pipeline, workItemId, { company: "Other" });
      expect(second.ok ? null : second.error).toMatchObject({
        status: 409,
      });
    },
  );
});
