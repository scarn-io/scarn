import { describe, expect, expectTypeOf, test } from "bun:test";
import { defineConnector, Mcp } from "../src/connectors";
import {
  defineCodeStep,
  failStep,
  Features,
  type CodeStepContext,
  type CodeStepRun,
} from "../src/steps";
import { createFakeRun } from "../src/testing";

const docs = defineConnector({
  id: "docs",
  label: "Docs",
  description: "The docs.",
  backend: Mcp.ref("docs"),
});

const run: CodeStepRun = {
  taskId: "task-1",
  pipelineRunId: "run-1",
  nodeId: "ci",
  taskRunUrl: "https://scarn.test/acme/shop/runs/run-1",
};

describe("defineCodeStep: context.run", () => {
  test("every step's context has run, with nullable fields", () => {
    expectTypeOf<CodeStepContext["run"]>().toEqualTypeOf<CodeStepRun>();
    expectTypeOf<CodeStepRun>().toEqualTypeOf<{
      taskId: string | null;
      pipelineRunId: string | null;
      nodeId: string | null;
      taskRunUrl: string | null;
    }>();
  });

  test("run reaches a step that also gets connectors and a store", async () => {
    let seen: { run: CodeStepRun; clients: string[] } | undefined;
    const step = defineCodeStep({
      key: "link-back",
      name: "Link back",
      connectors: { docs },
      features: [Features.store.read({ namespace: "links" })],
      fn: (_input, context) => {
        seen = {
          run: context.run,
          clients: [typeof context.connectors.docs.call, typeof context.store],
        };
        return {};
      },
    });
    await step.entrypoint?.fn({}, { artifactsDir: "/a", fail: failStep, run });
    expect(seen).toEqual({ run, clients: ["function", "object"] });
  });
});

describe("a worker too old to send run", () => {
  test("gives a step with connectors nulls", async () => {
    let seen: CodeStepRun | undefined;
    const step = defineCodeStep({
      key: "link-back",
      name: "Link back",
      connectors: { docs },
      fn: (_input, context) => {
        seen = context.run;
        return {};
      },
    });
    await step.entrypoint?.fn({}, { artifactsDir: "/a", fail: failStep });
    expect(seen).toEqual(createFakeRun());
  });
});

describe("createFakeRun", () => {
  test("is all null by default and takes any field", () => {
    const unknown = {
      taskId: null,
      pipelineRunId: null,
      nodeId: null,
      taskRunUrl: null,
    };
    expect(createFakeRun()).toEqual(unknown);
    expect(createFakeRun({ taskRunUrl: run.taskRunUrl })).toEqual({
      ...unknown,
      taskRunUrl: run.taskRunUrl,
    });
  });
});
