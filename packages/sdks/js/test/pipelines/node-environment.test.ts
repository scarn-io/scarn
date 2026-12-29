/**
 * A pipeline node choosing its step's environment (ADR 0039):
 * `.settings({ environment })` compiles to the node's `{ name, inputs? }`.
 */
import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { stepNodeSchema } from "@scarn/sdk/contracts/pipeline-document";
import { defineEnvironment } from "@scarn/sdk/environments";
import { Env, Runtime, defineStep } from "@scarn/sdk/steps";
import { definePipeline, succeed } from "@scarn/sdk/pipelines";
import { authoringError } from "../test-support";

const browser = defineEnvironment({
  name: "browser",
  inputs: z.object({
    appUrl: z.url(),
    locale: z.enum(["en-US", "en-GB"]).default("en-US"),
  }),
  vars: ({ inputs }) => ({
    APP_URL: inputs.appUrl,
    LOCALE: inputs.locale,
    TEST_PASSWORD: Env.secret("E2E_PASSWORD"),
  }),
});

const plain = defineEnvironment({
  name: "plain",
  vars: { APP_URL: "https://plain.example.com", LOCALE: "en-US" },
});

const unrelated = defineEnvironment({
  name: "unrelated",
  vars: { OTHER: "x" },
});

const smoke = defineStep({
  key: "smoke-test",
  name: "Smoke test",
  input: z.object({ previewUrl: z.string() }),
  environment: browser.with(({ input }) => ({ appUrl: input["previewUrl"] })),
  agentPrompt: ({ env }) => `Open ${env.APP_URL} in ${env.LOCALE}.`,
});

const byName = defineStep({
  key: "by-name",
  name: "By name",
  environment: "staging",
  agentPrompt: "Check it.",
});

const repoDefault = defineStep({
  key: "repo-default",
  name: "Repo default",
  agentPrompt: "Check it.",
});

const inline = defineStep({
  key: "smoke-test",
  name: "Smoke test",
  environment: { runtime: Runtime.host(), vars: { APP_URL: "x" } },
  agentPrompt: "Check it.",
});

const done = succeed("done");

function nodeOf(step: typeof smoke | typeof byName, environment: object) {
  const pipeline = definePipeline({
    key: "release",
    start: step({ previewUrl: "https://preview.example.com" }),
    flow: [step.settings({ environment } as never).next(done)],
  });
  return pipeline.document.nodes[step.key];
}

describe("node environment overrides", () => {
  test("a name compiles to { name }", () => {
    const pipeline = definePipeline({
      key: "release",
      start: byName(),
      flow: [byName.settings({ environment: "browser-eu" }).next(done)],
    });
    const node = pipeline.document.nodes["by-name"];
    expect(node).toMatchObject({ environment: { name: "browser-eu" } });
    expect(stepNodeSchema.parse(node)).toEqual(node as never);
  });

  test("a bound handle compiles to { name, inputs }", () => {
    const smokeStaging = smoke.as("smokeStaging");
    const pipeline = definePipeline({
      key: "release",
      start: smoke({ previewUrl: "https://preview.example.com" }),
      flow: [
        smoke.next(() => smokeStaging({ previewUrl: "https://s.example.com" })),
        smokeStaging
          .settings({
            title: "Smoke test on staging",
            environment: browser.with({
              appUrl: "https://staging.example.com",
              locale: "en-GB",
            }),
          })
          .next(done),
      ],
    });
    const node = pipeline.document.nodes["smokeStaging"];
    expect(node).toMatchObject({
      title: "Smoke test on staging",
      environment: {
        name: "browser",
        inputs: { appUrl: "https://staging.example.com", locale: "en-GB" },
      },
    });
    expect(stepNodeSchema.parse(node)).toEqual(node as never);
    expect(pipeline.document.nodes["smoke-test"]).not.toHaveProperty(
      "environment",
    );
  });

  test("a template binding over the step's input compiles as written", () => {
    const node = nodeOf(
      smoke,
      browser.with(({ input }) => ({ appUrl: input["previewUrl"] })),
    );
    expect(node).toMatchObject({
      environment: {
        name: "browser",
        inputs: { appUrl: "{{input.previewUrl}}" },
      },
    });
  });

  test("a handle without bindings drops inputs", () => {
    expect(nodeOf(smoke, plain)).toMatchObject({
      environment: { name: "plain" },
    });
    expect(
      (nodeOf(smoke, plain) as { environment: object }).environment,
    ).not.toHaveProperty("inputs");
    expect(
      (nodeOf(smoke, plain.with({})) as { environment: object }).environment,
    ).toEqual({ name: "plain" });
  });

  test("a step on the repo default may be overridden", () => {
    const pipeline = definePipeline({
      key: "release",
      start: repoDefault(),
      flow: [repoDefault.settings({ environment: plain }).next(done)],
    });
    expect(pipeline.document.nodes["repo-default"]).toMatchObject({
      environment: { name: "plain" },
    });
  });

  test("a step with an inline environment may be overridden", () => {
    const pipeline = definePipeline({
      key: "release",
      start: inline(),
      flow: [inline.settings({ environment: plain }).next(done)],
    });
    expect(pipeline.document.nodes["smoke-test"]).toMatchObject({
      environment: { name: "plain" },
    });
  });

  test("an inline override is refused", () => {
    expect(
      authoringError(() =>
        // @ts-expect-error a node can only choose a named environment
        byName.settings({ environment: { runtime: Runtime.host() } }),
      ).code,
    ).toBe("PIPELINE_ENVIRONMENT_INLINE");
  });

  test("a handle with a required input unbound is refused", () => {
    expect(() =>
      // @ts-expect-error browser requires appUrl
      smoke.settings({ environment: browser }),
    ).toThrow('input "appUrl" is required');
  });

  test("a binding that reads a field the step's input lacks is refused", () => {
    expect(
      authoringError(() =>
        smoke.settings({
          environment: browser.with(({ input }) => ({ appUrl: input["nope"] })),
        }),
      ).code,
    ).toBe("ENVIRONMENT_INPUT_FIELD_UNKNOWN");
  });

  test("a bad environment name is refused", () => {
    expect(
      authoringError(() => byName.settings({ environment: "Not A Name" })).code,
    ).toBe("PIPELINE_ENVIRONMENT_INVALID");
  });

  test("a handle's vars aren't checked against the prompt; the worker checks them", () => {
    expect(nodeOf(smoke, unrelated)).toMatchObject({
      environment: { name: "unrelated" },
    });
  });
});
