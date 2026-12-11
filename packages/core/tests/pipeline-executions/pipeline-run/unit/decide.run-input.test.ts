import { describe, expect, test } from "bun:test";
import { RunSimulator } from "./engine-harness";
import { bugPipeline, bugSteps, clone } from "./engine-fixtures";

const evaluation = {
  quality: 0.9,
  hasRumSession: false,
  maxAttempts: 3,
  summary: "crash",
};

function pipelineReadingRunInput() {
  const document = clone(bugPipeline()) as ReturnType<typeof bugPipeline> & {
    inputSchema?: object;
  };
  document.inputSchema = {
    type: "object",
    properties: {
      company: { type: "string" },
      email: { type: "string" },
      useSession: { type: "boolean" },
    },
    required: ["company", "email", "useSession"],
    additionalProperties: false,
  };
  document.start.args = {
    companyNames: "run.input.company",
    employeeEmails: "run.input.email",
  } as never;
  const next = document.nodes.evaluate.next;
  const session = next.routes[1] as unknown as {
    when: object;
    args: Record<string, string>;
  };
  session.when = { path: "run.input.useSession", op: "equal", value: true };
  session.args["employeeEmails"] = "run.input.email";
  next.otherwise.args.companyNames = "run.input.company";
  return document;
}

const input = { company: "Initech", email: "bill@initech.test" };

describe("decide: run.input refs", () => {
  test.concurrent("the start transition binds the run's input", () => {
    const run = new RunSimulator(pipelineReadingRunInput(), bugSteps, {
      ...input,
      useSession: false,
    }).start();
    expect(run.open("evaluate").input).toEqual({
      companyNames: "Initech",
      employeeEmails: "bill@initech.test",
    });
  });

  test.concurrent("later args read the run's input", () => {
    const run = new RunSimulator(pipelineReadingRunInput(), bugSteps, {
      ...input,
      useSession: false,
    }).start();
    run.succeed("evaluate", evaluation);
    expect(run.open("reproduce-from-logs").input).toEqual({
      companyNames: "Initech",
      employeeEmails: "bill@initech.test",
      evaluation,
    });
  });

  test.concurrent("conditions read the run's input", () => {
    const run = new RunSimulator(pipelineReadingRunInput(), bugSteps, {
      ...input,
      useSession: true,
    }).start();
    run.succeed("evaluate", evaluation);
    expect(run.open("reproduce-from-session").input).toMatchObject({
      employeeEmails: "bill@initech.test",
    });
    expect(run.visits("reproduce-from-logs")).toEqual([]);
  });
});
