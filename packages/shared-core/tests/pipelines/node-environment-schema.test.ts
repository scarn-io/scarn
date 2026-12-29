/**
 * The step node's `environment` (ADR 0039) as the SDK compiles it, read by
 * the pipeline document schema.
 */
import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { defineEnvironment } from "@scarn/sdk/environments";
import { definePipeline, succeed } from "@scarn/sdk/pipelines";
import { defineStep } from "@scarn/sdk/steps";
import { stepNodeSchema } from "../../src/pipelines";

const browser = defineEnvironment({
  name: "browser",
  inputs: z.object({ appUrl: z.url() }),
  vars: ({ inputs }) => ({ APP_URL: inputs.appUrl }),
});

const smoke = defineStep({
  key: "smoke-test",
  name: "Smoke test",
  environment: "staging",
  agentPrompt: "Check it.",
});

const nodeWith = (environment: object) =>
  definePipeline({
    key: "release",
    start: smoke(),
    flow: [smoke.settings({ environment } as never).next(succeed("done"))],
  }).document.nodes["smoke-test"];

describe("step node environment", () => {
  test("a name parses as written", () => {
    const node = nodeWith("browser-eu" as never);
    expect(stepNodeSchema.parse(node)).toEqual(node as never);
  });

  test("a bound handle parses as written", () => {
    const node = nodeWith(browser.with({ appUrl: "https://s.example.com" }));
    expect(node).toMatchObject({
      environment: {
        name: "browser",
        inputs: { appUrl: "https://s.example.com" },
      },
    });
    expect(stepNodeSchema.parse(node)).toEqual(node as never);
  });

  test("a bad environment name fails the schema", () => {
    const node = nodeWith("Not A Name" as never);
    expect(stepNodeSchema.safeParse(node).success).toBe(false);
  });
});
