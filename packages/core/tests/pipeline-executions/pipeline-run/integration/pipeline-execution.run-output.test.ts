import { beforeAll, describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import type { PipelineDocument } from "@scarn/sdk/contracts/pipeline-document";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { serialTest } from "tests/utils";
import { createPipelineFromDocument } from "tests/pipeline-definitions/pipeline-test-support";
import { getDb } from "@/lib/db";
import { pipelineRuns } from "@/lib/db/schema";
import { createPipelineRun } from "@/pipeline-executions/pipeline-run/application/create-pipeline-run";
import { createPipelineRunHarness } from "./pipeline-run-test-support";

describe("pipeline run output", () => {
  const harness = createPipelineRunHarness("pipeline-run-output");

  beforeAll(async () => {
    await harness.setUp();
  });

  const document = (): PipelineDocument => ({
    schemaVersion: 1,
    key: harness.uniqueKey("run-output"),
    outputSchema: {
      type: "object",
      properties: { reply: { type: "string" } },
      required: ["reply"],
      additionalProperties: false,
    },
    start: { to: "answer" },
    nodes: {
      answer: {
        kind: "step",
        step: harness.requireSetup().stepKey,
        next: { routes: [{ to: "done", args: { reply: "result.summary" } }] },
      },
      done: { kind: "succeed" },
    },
  });

  const start = async (): Promise<UuidV7> => {
    const { projectId, userId, headers } = harness.requireSetup();
    const definition = await createPipelineFromDocument(
      harness.apiClient,
      headers,
      projectId,
      document(),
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
    return started.value.id;
  };

  const answer = async (summary: string | number) => {
    const [claimed] = await harness.claim(null);
    if (!claimed) {
      throw new Error("Expected a claim");
    }
    await harness.complete(claimed, "succeeded", { summary });
  };

  const stored = async (runId: UuidV7) => {
    const [row] = await getDb()
      .select({
        status: pipelineRuns.status,
        outputJson: pipelineRuns.outputJson,
        errorJson: pipelineRuns.errorJson,
      })
      .from(pipelineRuns)
      .where(eq(pipelineRuns.id, runId));
    return row;
  };

  serialTest(
    "a run stores its output, a rerun clears it and completing sets it again",
    async () => {
      const runId = await start();
      expect((await stored(runId))?.outputJson).toBeNull();

      await answer("first reply");
      expect(await stored(runId)).toMatchObject({
        status: "succeeded",
        outputJson: { reply: "first reply" },
      });

      const finished = await harness.getRun(runId);
      const rerun = await harness
        .visitRoutes(runId, harness.visitOf(finished, "answer").id)
        .rerun.post(undefined, { headers: harness.requireSetup().headers });
      expect(rerun.error).toBeNull();
      expect(await stored(runId)).toMatchObject({
        status: "active",
        outputJson: null,
      });

      await answer("second reply");
      expect(await stored(runId)).toMatchObject({
        status: "succeeded",
        outputJson: { reply: "second reply" },
      });
    },
  );

  serialTest("output that doesn't fit outputSchema fails the run", async () => {
    const runId = await start();
    await answer(42);
    expect(await stored(runId)).toMatchObject({
      status: "failed",
      outputJson: null,
      errorJson: {
        name: "PIPELINE_RUN_OUTPUT_INVALID",
        cause: { problems: [{ name: "reply" }] },
      },
    });
  });
});
