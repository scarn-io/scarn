import { describe, expect } from "bun:test";
import type {
  JsonSchema,
  PipelineDocument,
} from "@scarn/sdk/contracts/pipeline-document";
import { grant } from "tests/tasks/task/grants-test-support";
import { concurrentTest } from "tests/utils";
import {
  createPipelineFromDocument,
  singleStepPipelineDocument,
} from "../../pipeline-test-support";
import {
  createRunnerHarness,
  projectAutomation,
  uniqueKey,
  type RunnerHarness,
  type Step,
} from "./automation-runner-test-support";

const REPLY_OUTPUT = {
  schema: {
    type: "object",
    properties: { reply: { type: "string" } },
    required: ["reply"],
  },
  args: { reply: { value: "Done." } },
} satisfies {
  schema: JsonSchema;
  args: Record<string, { value: string | number }>;
};

/**
 * A single-step pipeline over `step`. With `output`, it declares
 * `outputSchema` and its step passes `output.args` into the succeed node.
 */
const createMentionPipeline = async (
  h: RunnerHarness,
  step: Step,
  output?: {
    schema: JsonSchema;
    args: Record<string, { value: string | number }>;
  },
) => {
  const document: PipelineDocument = output
    ? {
        schemaVersion: 1,
        key: uniqueKey("answer"),
        outputSchema: output.schema as Exclude<JsonSchema, boolean>,
        start: { to: "answer" },
        nodes: {
          answer: {
            kind: "step",
            step: step.key,
            next: { routes: [{ to: "done", args: output.args }] },
          },
          done: { kind: "succeed" },
        },
      }
    : singleStepPipelineDocument(uniqueKey("answer"), step.key);
  return await createPipelineFromDocument(
    h.apiClient,
    h.headers,
    h.projectId,
    document,
  );
};

const mentionAutomation = (key: string, pipelineKey: string) =>
  projectAutomation(key, [
    {
      key: "answer",
      event: "slack.mention",
      next: { routes: [{ kind: "pipeline", to: pipelineKey }] },
    },
  ]);

const publishRequest = async (
  h: RunnerHarness,
  document: ReturnType<typeof projectAutomation>,
) =>
  await h.apiClient.api
    .projects({ projectId: h.projectId })
    .automations({ key: document.key })
    .put({ document }, { headers: h.headers });

const overlapWarning = (key: string) =>
  `Automation "${key}" also handles slack.mention; the first matching rule (by automation key, then rule order) starts a run.`;

describe("publishing a slack.mention automation", () => {
  concurrentTest(
    "a target pipeline with no outputSchema is AUTOMATION_SLACK_TARGET_NO_REPLY",
    async () => {
      const h = await createRunnerHarness("mention-no-output");
      const pipeline = await createMentionPipeline(
        h,
        await h.createStep("answer"),
      );
      const { data, error } = await publishRequest(
        h,
        mentionAutomation(uniqueKey("mentions"), pipeline.key),
      );
      expect(data).toBeNull();
      expect(error?.status).toBe(422);
      expect(error?.value).toMatchObject({
        code: "AUTOMATION_SLACK_TARGET_NO_REPLY",
      });
    },
  );

  concurrentTest(
    "a target pipeline whose output has no string reply is AUTOMATION_SLACK_TARGET_NO_REPLY",
    async () => {
      const h = await createRunnerHarness("mention-no-reply");
      const pipeline = await createMentionPipeline(
        h,
        await h.createStep("answer"),
        {
          schema: {
            type: "object",
            properties: {
              reply: { type: "number" },
              summary: { type: "string" },
            },
          },
          args: { reply: { value: 1 }, summary: { value: "Done." } },
        },
      );
      const { error } = await publishRequest(
        h,
        mentionAutomation(uniqueKey("mentions"), pipeline.key),
      );
      expect(error?.status).toBe(422);
      expect(error?.value).toMatchObject({
        code: "AUTOMATION_SLACK_TARGET_NO_REPLY",
      });
    },
  );

  concurrentTest(
    "a target pipeline with a string reply publishes",
    async () => {
      const h = await createRunnerHarness("mention-reply");
      const pipeline = await createMentionPipeline(
        h,
        await h.createStep("answer"),
        {
          schema: {
            type: "object",
            properties: { reply: { type: ["string", "null"] } },
          },
          args: { reply: { value: "Done." } },
        },
      );
      const published = await h.publish(
        mentionAutomation(uniqueKey("mentions"), pipeline.key),
      );
      expect(published.published).toBe(true);
      expect(published.warnings).toEqual([]);
    },
  );

  concurrentTest(
    "a target pipeline whose step has self grants publishes with a warning",
    async () => {
      const h = await createRunnerHarness("mention-grants");
      const step = await h.createStep("answer", {
        grants: [grant("read", "project"), grant("update", "self")],
      });
      const pipeline = await createMentionPipeline(h, step, REPLY_OUTPUT);
      const published = await h.publish(
        mentionAutomation(uniqueKey("mentions"), pipeline.key),
      );
      expect(published.published).toBe(true);
      expect(published.warnings).toEqual([
        `pipeline "${pipeline.key}" step "${step.key}" has self grants, which a integrations.slack.mention run (no work item) won't get`,
      ]);
    },
  );
});

describe("several automations handling slack.mention", () => {
  const setUp = async (label: string) => {
    const h = await createRunnerHarness(label);
    const pipeline = await createMentionPipeline(
      h,
      await h.createStep("answer"),
      REPLY_OUTPUT,
    );
    const first = uniqueKey("first");
    await h.publish(mentionAutomation(first, pipeline.key));
    return { h, pipeline, first };
  };

  concurrentTest(
    "publishing while another enabled automation handles it warns",
    async () => {
      const { h, pipeline, first } = await setUp("mention-overlap");
      await h.enable(first);
      const published = await h.publish(
        mentionAutomation(uniqueKey("second"), pipeline.key),
      );
      expect(published.published).toBe(true);
      expect(published.warnings).toEqual([overlapWarning(first)]);
    },
  );

  concurrentTest("a disabled automation handling it doesn't warn", async () => {
    const { h, pipeline } = await setUp("mention-overlap-disabled");
    const second = uniqueKey("second");
    expect(
      (await h.publish(mentionAutomation(second, pipeline.key))).warnings,
    ).toEqual([]);
    expect((await h.enable(second)).warnings).toEqual([]);
  });

  concurrentTest(
    "enabling while another enabled automation handles it warns",
    async () => {
      const { h, pipeline, first } = await setUp("mention-overlap-enable");
      const second = uniqueKey("second");
      await h.publish(mentionAutomation(second, pipeline.key));
      await h.enable(first);
      const enabled = await h.enable(second);
      expect(enabled.enabled).toBe(true);
      expect(enabled.warnings).toEqual([overlapWarning(first)]);
    },
  );
});
