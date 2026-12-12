import { describe, expect, test } from "bun:test";
import type { StepCatalog } from "@scarn/sdk/contracts/pipeline-document";
import { ENGINE_ERRORS } from "@/pipeline-executions/pipeline-run/domain/engine/types";
import { obj } from "./engine-fixture-schema";
import { RunSimulator } from "./engine-harness";

const steps: StepCatalog = {
  answer: {
    inputSchema: obj("AnswerInput", {}),
    resultSchema: obj(
      "AnswerResult",
      { summary: { type: ["string", "number"] } },
      [],
    ),
    errors: [],
    sideEffects: false,
  },
  list: {
    inputSchema: obj("ListInput", {}),
    resultSchema: obj("ListResult", {
      files: { type: "array", items: { type: "string" } },
    }),
    errors: [],
    sideEffects: false,
  },
};

const outputSchema = {
  type: "object",
  properties: { reply: { type: ["string", "number"] } },
  required: ["reply"],
  additionalProperties: false,
};

function answerPipeline() {
  return {
    schemaVersion: 1,
    key: "answer",
    outputSchema,
    start: { to: "answer" },
    nodes: {
      answer: {
        kind: "step",
        step: "answer",
        next: {
          routes: [{ to: "answered", args: { reply: "result.summary" } }],
        },
      },
      answered: { kind: "succeed" },
    },
  };
}

function lanesPipeline() {
  return {
    schemaVersion: 1,
    key: "lanes",
    outputSchema,
    start: { to: "list" },
    nodes: {
      list: {
        kind: "step",
        step: "list",
        next: {
          routes: [
            {
              to: "done",
              each: { over: "result.files" },
              args: { reply: "item" },
            },
          ],
        },
      },
      done: { kind: "succeed" },
    },
  };
}

describe("decide: run output", () => {
  test.concurrent("the run stores its succeed node's args as output", () => {
    const run = new RunSimulator(answerPipeline(), steps).start();
    expect(run.state.run.output).toBeNull();
    run.succeed("answer", { summary: "done" });
    expect(run.state.run).toMatchObject({
      status: "succeeded",
      endNodeId: "answered",
      output: { reply: "done" },
    });
  });

  test.concurrent("output that doesn't fit outputSchema fails the run", () => {
    const run = new RunSimulator(answerPipeline(), steps).start();
    Object.assign(run.document, {
      outputSchema: {
        ...outputSchema,
        properties: { reply: { type: "string" } },
      },
    });
    run.succeed("answer", { summary: 42 });
    expect(run.state.run.status).toBe("failed");
    expect(run.state.run.output).toBeNull();
    expect(run.state.run.error).toMatchObject({
      name: ENGINE_ERRORS.outputInvalid,
      cause: { problems: [{ name: "reply" }] },
    });
    expect(run.visits("answered")[0]).toMatchObject({
      status: "failed",
      error: { name: ENGINE_ERRORS.outputInvalid },
    });
  });

  test.concurrent("a missing output field fails the run", () => {
    const run = new RunSimulator(answerPipeline(), steps).start();
    run.succeed("answer", {});
    expect(run.state.run.status).toBe("failed");
    expect(run.state.run.error?.name).toBe(ENGINE_ERRORS.outputInvalid);
    expect(run.state.run.error?.message).toContain(
      'Missing output field "reply"',
    );
  });

  test.concurrent(
    "rerunning clears the output, and completing sets it again",
    () => {
      const run = new RunSimulator(answerPipeline(), steps).start();
      run.succeed("answer", { summary: "first" });
      expect(run.state.run.output).toEqual({ reply: "first" });
      run.rerun(run.visits("answer")[0]?.id as string);
      expect(run.state.run).toMatchObject({ status: "active", output: null });
      run.succeed("answer", { summary: "second" });
      expect(run.state.run).toMatchObject({
        status: "succeeded",
        output: { reply: "second" },
      });
    },
  );

  test.concurrent(
    "a run whose path ends in lanes takes the last lane's succeed args",
    () => {
      const run = new RunSimulator(lanesPipeline(), steps).start();
      run.succeed("list", { files: ["a", "b"] });
      expect(run.state.run).toMatchObject({
        status: "succeeded",
        output: { reply: "b" },
      });
    },
  );
});
