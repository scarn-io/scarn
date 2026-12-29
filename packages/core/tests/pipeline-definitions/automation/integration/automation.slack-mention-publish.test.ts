import { describe, expect } from "bun:test";
import type {
  JsonSchema,
  PipelineDocument,
} from "@scarn/shared-core/pipelines";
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

const CHANNEL_FILTER = {
  path: "event.slack.channelId",
  op: "equal",
  value: "C1",
};

const mentionAutomation = (
  key: string,
  target: { kind: "pipeline" | "step"; to: string },
  when: object | null = CHANNEL_FILTER,
) =>
  projectAutomation(key, [
    {
      key: "answer",
      event: "integrations.slack.mention",
      next: {
        routes: [{ ...(when === null ? {} : { when }), ...target }],
      },
    },
  ]);

const noFilterWarning = (target: string) =>
  `AUTOMATION_SLACK_RULE_NO_CHANNEL_FILTER: Slack mention rule 'answer' ${target} doesn't check event.slack.channelId, so it answers in every channel the bot is in. Filter with equal(r.event.slack.channelId, "C…") in \`when\`.`;

describe("publishing a Slack mention automation", () => {
  concurrentTest("a pipeline without output.reply publishes", async () => {
    const h = await createRunnerHarness("mention-no-output");
    const pipeline = await createMentionPipeline(
      h,
      await h.createStep("answer"),
    );
    const published = await h.publish(
      mentionAutomation(uniqueKey("mentions"), {
        kind: "pipeline",
        to: pipeline.key,
      }),
    );
    expect(published.published).toBe(true);
    expect(published.warnings).toEqual([]);
  });

  concurrentTest("a step target publishes", async () => {
    const h = await createRunnerHarness("mention-step");
    const step = await h.createStep("answer");
    const published = await h.publish(
      mentionAutomation(uniqueKey("mentions"), { kind: "step", to: step.key }),
    );
    expect(published.published).toBe(true);
    expect(published.warnings).toEqual([]);
  });

  concurrentTest("a rule without a channel condition warns", async () => {
    const h = await createRunnerHarness("mention-no-filter");
    const pipeline = await createMentionPipeline(
      h,
      await h.createStep("answer"),
    );
    const key = uniqueKey("mentions");
    const document = projectAutomation(key, [
      {
        key: "answer",
        event: "integrations.slack.mention",
        next: {
          routes: [
            {
              when: { path: "event.slack.userId", op: "equal", value: "U1" },
              kind: "pipeline",
              to: pipeline.key,
            },
          ],
          otherwise: { kind: "pipeline", to: pipeline.key },
        },
      },
    ]);
    const published = await h.publish(document);
    expect(published.published).toBe(true);
    expect(published.warnings).toEqual([
      noFilterWarning("route 0"),
      noFilterWarning("otherwise"),
    ]);
    const enabled = await h.enable(key);
    expect(enabled.warnings).toEqual([
      noFilterWarning("route 0"),
      noFilterWarning("otherwise"),
    ]);
  });

  concurrentTest("a route with no when counts as unfiltered", async () => {
    const h = await createRunnerHarness("mention-no-when");
    const pipeline = await createMentionPipeline(
      h,
      await h.createStep("answer"),
    );
    const published = await h.publish(
      mentionAutomation(
        uniqueKey("mentions"),
        { kind: "pipeline", to: pipeline.key },
        null,
      ),
    );
    expect(published.published).toBe(true);
    expect(published.warnings).toEqual([noFilterWarning("route 0")]);
  });

  concurrentTest(
    "a channel condition inside all or any has no warning",
    async () => {
      const h = await createRunnerHarness("mention-nested-filter");
      const pipeline = await createMentionPipeline(
        h,
        await h.createStep("answer"),
      );
      const userIs = { path: "event.slack.userId", op: "equal", value: "U1" };
      const published = await h.publish(
        projectAutomation(uniqueKey("mentions"), [
          {
            key: "answer",
            event: "integrations.slack.mention",
            next: {
              routes: [
                {
                  when: { all: [userIs, { any: [CHANNEL_FILTER, userIs] }] },
                  kind: "pipeline",
                  to: pipeline.key,
                },
                {
                  when: { any: [CHANNEL_FILTER] },
                  kind: "pipeline",
                  to: pipeline.key,
                },
              ],
              otherwise: { kind: "skip" },
            },
          },
        ]),
      );
      expect(published.published).toBe(true);
      expect(published.warnings).toEqual([]);
    },
  );

  concurrentTest("omitted concurrency gets the default", async () => {
    const h = await createRunnerHarness("mention-concurrency");
    const pipeline = await createMentionPipeline(
      h,
      await h.createStep("answer"),
    );
    const published = await h.publish(
      mentionAutomation(uniqueKey("mentions"), {
        kind: "pipeline",
        to: pipeline.key,
      }),
    );
    expect(published.automation.latestVersion?.document["rules"]).toMatchObject(
      [
        {
          event: "integrations.slack.mention",
          concurrency: { max: 3, waiting: 20 },
        },
      ],
    );
  });

  concurrentTest(
    "a target pipeline whose step has self grants publishes with a warning",
    async () => {
      const h = await createRunnerHarness("mention-grants");
      const step = await h.createStep("answer", {
        grants: [grant("read", "project"), grant("update", "self")],
      });
      const pipeline = await createMentionPipeline(h, step, REPLY_OUTPUT);
      const published = await h.publish(
        mentionAutomation(uniqueKey("mentions"), {
          kind: "pipeline",
          to: pipeline.key,
        }),
      );
      expect(published.published).toBe(true);
      expect(published.warnings).toEqual([
        `pipeline "${pipeline.key}" step "${step.key}" has self grants, which a integrations.slack.mention run (no work item) won't get`,
      ]);
    },
  );
});
