import { describe, expect, test } from "bun:test";
import {
  stepHasSideEffects,
  type StepCatalog,
} from "@scarn/sdk/contracts/pipeline-document";
import { validatePipeline, type ValidationWarning } from "../../src/pipelines";
import { obj } from "./fixture-schema";
import { decisionPipeline, decisionSteps } from "./fixtures-decision";
import { clone, type Doc } from "./fixtures";
import { stepOf } from "./helpers";

const none = obj("None", {});

function catalog(
  steps: Record<string, Parameters<typeof stepHasSideEffects>[0]>,
): StepCatalog {
  return Object.fromEntries(
    Object.entries(steps).map(([key, step]) => [
      key,
      {
        inputSchema: none,
        resultSchema: none,
        errors: [],
        sideEffects: stepHasSideEffects(step),
      },
    ]),
  );
}

const readOnly = { mode: "readOnly" } as const;

const steps = catalog({
  look: { grants: [{ action: "read" }], repo: readOnly },
  post: { grants: [{ action: "comment" }], repo: readOnly },
  push: { grants: [], repo: { mode: "readWrite" } },
  defaulted: { grants: [] },
});

function ungated(document: object, using: StepCatalog = steps) {
  const result = validatePipeline(document, using);
  expect(result.errors).toEqual([]);
  return result.warnings.filter(
    (warning: ValidationWarning) =>
      warning.code === "PIPELINE_UNGATED_SIDE_EFFECT",
  );
}

const decide = (approve: string, reject = "done") => ({
  kind: "wait",
  for: "decision",
  actions: [
    { key: "approve", label: "Approve" },
    { key: "reject", label: "Reject" },
  ],
  next: {
    routes: [
      {
        when: { path: "result.action", op: "equal", value: "approve" },
        to: approve,
      },
    ],
    otherwise: { to: reject },
  },
});

const step = (name: string, to: string, extra: object = {}) => ({
  kind: "step",
  step: name,
  next: { routes: [{ to }] },
  ...extra,
});

function pipeline(start: string, nodes: Record<string, object>): Doc {
  return clone({
    schemaVersion: 1,
    key: "gates",
    start: { to: start },
    nodes: { ...nodes, done: { kind: "succeed" } },
  });
}

describe("PIPELINE_UNGATED_SIDE_EFFECT", () => {
  test("warns at a step with a write grant the run reaches without a decision", () => {
    const document = pipeline("look", {
      look: step("look", "post"),
      post: step("post", "done"),
    });

    expect(ungated(document)).toEqual([
      {
        code: "PIPELINE_UNGATED_SIDE_EFFECT",
        path: "/nodes/post",
        message:
          '"post" runs step "post", which has side effects, and the run can reach it without a person deciding',
        hint: 'Put a "decision" wait before it',
      },
    ]);
  });

  test("doesn't warn at a step that runs only after a decision", () => {
    const document = pipeline("look", {
      look: step("look", "review"),
      review: decide("post"),
      post: step("post", "done"),
    });

    expect(ungated(document)).toEqual([]);
  });

  test("warns when one path to the step skips the decision", () => {
    const document = pipeline("look", {
      look: {
        kind: "step",
        step: "look",
        next: {
          routes: [
            {
              when: { path: "result", op: "exists" },
              to: "post",
            },
          ],
          otherwise: { to: "review" },
        },
      },
      review: decide("post"),
      post: step("post", "done"),
    });

    expect(ungated(document).map((warning) => warning.path)).toEqual([
      "/nodes/post",
    ]);
  });

  test("doesn't warn at a step that only reads", () => {
    const document = pipeline("look", { look: step("look", "done") });

    expect(ungated(document)).toEqual([]);
  });

  test("counts a readWrite repo, and a step with no repo, as side effects", () => {
    const document = pipeline("push", {
      push: step("push", "defaulted"),
      defaulted: step("defaulted", "done"),
    });

    expect(ungated(document).map((warning) => warning.path)).toEqual([
      "/nodes/push",
      "/nodes/defaulted",
    ]);
  });

  test("a decision wait's catch doesn't gate: nobody decided", () => {
    const document = pipeline("look", {
      look: step("look", "review"),
      review: {
        ...decide("done"),
        maxRuns: 1,
        catch: [{ on: ["Scarn.MaxRunsExceeded"], to: "post" }],
      },
      post: step("post", "done"),
    });

    expect(ungated(document).map((warning) => warning.path)).toEqual([
      "/nodes/post",
    ]);
  });

  test("terminates on loops and retries", () => {
    const document = pipeline("look", {
      look: step("look", "post", {
        retry: [{ on: ["Scarn.StepFailed"], maxAttempts: 3 }],
        maxRuns: 3,
      }),
      post: {
        kind: "step",
        step: "post",
        maxRuns: 3,
        next: {
          routes: [{ when: { path: "result", op: "exists" }, to: "look" }],
          otherwise: { to: "done" },
        },
      },
    });

    expect(ungated(document).map((warning) => warning.path)).toEqual([
      "/nodes/post",
    ]);
  });

  test("a revise loop back through the decision stays gated", () => {
    const writes: StepCatalog = {
      ...decisionSteps,
      "apply-fix": { ...stepOf(decisionSteps, "apply-fix"), sideEffects: true },
    };

    expect(ungated(decisionPipeline(), writes)).toEqual([]);
  });
});
