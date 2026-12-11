import { beforeAll, describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import type { AnyJsonObject } from "@scarn/core/common/contracts/json";
import { parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { pipelineRuns } from "@/lib/db/schema";
import { createPipelineFromDocument } from "tests/pipeline-definitions/pipeline-test-support";
import type { PipelineDocument } from "@scarn/sdk/contracts/pipeline-document";
import { concurrentTest, unwrapAsync } from "tests/utils";
import {
  childCreate,
  createRunnerHarness,
  uniqueKey,
  workItemAutomation,
  type RunnerHarness,
  type Step,
} from "./automation-runner-test-support";

/**
 * A work-item automation's pipeline target binds event values into the
 * run's input through its `args`, checked against the pipeline's current
 * input schema when the rule runs.
 */
describe("work-item automations: pipeline args", () => {
  let harness: RunnerHarness | undefined;
  let plan: Step | undefined;

  beforeAll(async () => {
    harness = await createRunnerHarness("work-item-args");
    plan = await harness.createStep("plan");
  });

  const requireSetup = () => {
    if (!harness || !plan) {
      throw new Error("Expected setup to complete");
    }
    return { h: harness, plan };
  };

  /** A parent with `rules` attached as a fresh automation. */
  const parentWith = async (rules: readonly object[]) => {
    const { h } = requireSetup();
    const key = uniqueKey("auto");
    await h.publish(workItemAutomation(key, rules));
    const parent = await h.createItem("Parent");
    await h.attach(parent, key);
    return { key, parent };
  };

  /** A one-step pipeline document whose input is `{ title, source }`. */
  const inputPipelineDocument = (
    key: string,
    titleSchema: AnyJsonObject,
  ): PipelineDocument => ({
    schemaVersion: 1,
    key,
    inputSchema: {
      type: "object",
      properties: { title: titleSchema, source: { type: "string" } },
      required: ["title", "source"],
      additionalProperties: false,
    },
    start: { to: "only" },
    nodes: {
      only: {
        kind: "step",
        step: requireSetup().plan.key,
        next: { routes: [{ to: "done" }] },
      },
      done: { kind: "succeed" },
    },
  });

  const createInputPipeline = async () => {
    const { h } = requireSetup();
    return await createPipelineFromDocument(
      h.apiClient,
      h.headers,
      h.projectId,
      inputPipelineDocument(uniqueKey("pipeline"), { type: "string" }),
    );
  };

  const pipelineOnChildCreated = (pipelineKey: string) => ({
    key: "child-created",
    event: "child.created",
    next: {
      routes: [
        {
          kind: "pipeline",
          to: pipelineKey,
          args: {
            title: "event.child.title",
            source: { value: "automation" },
          },
          on: "child",
        },
      ],
    },
  });

  concurrentTest(
    "a pipeline target's args bind event values into the run's input",
    async () => {
      const { h } = requireSetup();
      const pipeline = await createInputPipeline();
      const { key, parent } = await parentWith([
        pipelineOnChildCreated(pipeline.key),
      ]);
      const child = childCreate("Bound title");

      await h.runCreatingChildren(parent, [child]);

      expect(await h.activityOf(parent)).toEqual([
        `Automation ${key} · child.created · rule 1: started pipeline ${pipeline.key}`,
      ]);
      expect(
        await getDb()
          .select({
            workItemId: pipelineRuns.workItemId,
            inputJson: pipelineRuns.inputJson,
          })
          .from(pipelineRuns)
          .where(eq(pipelineRuns.pipelineGraphId, parseUuidV7(pipeline.id))),
      ).toEqual([
        {
          workItemId: child.workItemId,
          inputJson: { title: "Bound title", source: "automation" },
        },
      ]);
    },
  );

  concurrentTest(
    "a pipeline target whose bound input no longer fits fails its line and starts nothing",
    async () => {
      const { h } = requireSetup();
      const pipeline = await createInputPipeline();
      const { key, parent } = await parentWith([
        pipelineOnChildCreated(pipeline.key),
      ]);
      await unwrapAsync(
        h.apiClient.api["pipeline-definitions"]({
          pipelineDefinitionId: pipeline.id,
        }).versions.post(
          {
            document: inputPipelineDocument(pipeline.key, { type: "integer" }),
          },
          { headers: h.headers },
        ),
      );

      await h.runCreatingChildren(parent, [childCreate("Not a number")]);

      const [line] = await h.activityOf(parent);
      expect(line).toStartWith(
        `Automation ${key} · child.created · rule 1: failed: The input doesn't fit pipeline "${pipeline.key}"`,
      );
      expect(
        await getDb()
          .select({ id: pipelineRuns.id })
          .from(pipelineRuns)
          .where(eq(pipelineRuns.pipelineGraphId, parseUuidV7(pipeline.id))),
      ).toEqual([]);
    },
  );
});
