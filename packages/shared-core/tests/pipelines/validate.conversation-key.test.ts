import { describe, expect, test } from "bun:test";
import type { StepCatalog } from "@scarn/shared-core/pipelines";
import { validatePipeline } from "../../src/pipelines";
import { obj } from "./fixture-schema";
import { errorsOf, expectError } from "./helpers";

const steps: StepCatalog = {
  screen: {
    inputSchema: obj("ScreenInput", { request: { type: "string" } }),
    resultSchema: obj("ScreenResult", {
      safe: { type: "boolean" },
      files: { type: "array", items: { type: "string" } },
    }),
    errors: [],
    sideEffects: false,
  },
  answer: {
    inputSchema: obj("AnswerInput", { request: { type: "string" } }),
    resultSchema: null,
    errors: [],
    sideEffects: false,
  },
};

const inputSchema = obj("RunInput", {
  request: { type: "string" },
  threadKey: { type: "string" },
  count: { type: "number" },
});

/** `screen` then `answer`, one after the other; `conversation` sets `answer`'s. */
function sequential(conversation: Record<string, unknown>) {
  return {
    schemaVersion: 1,
    key: "keyed",
    inputSchema,
    start: { to: "screen", args: { request: "run.input.request" } },
    nodes: {
      screen: {
        kind: "step",
        step: "screen",
        conversation: { key: "run.input.threadKey" },
        next: {
          routes: [{ to: "answer", args: { request: "input.request" } }],
        },
      },
      answer: {
        kind: "step",
        step: "answer",
        conversation,
        next: { routes: [{ to: "done" }] },
      },
      done: { kind: "succeed" },
    },
  };
}

/** `screen` splits with `match: "all"` into `left` and `right`, both `answer` steps keyed as given. */
function allSplit(left: string, right: string) {
  const lane = (key: string) => ({
    kind: "step",
    step: "answer",
    conversation: { key },
    next: { routes: [{ to: "done" }] },
  });
  return {
    schemaVersion: 1,
    key: "keyed",
    inputSchema,
    start: { to: "screen", args: { request: "run.input.request" } },
    nodes: {
      screen: {
        kind: "step",
        step: "screen",
        next: {
          match: "all",
          routes: [
            { to: "left", args: { request: "input.request" } },
            { to: "right", args: { request: "input.request" } },
          ],
        },
      },
      left: lane(left),
      right: lane(right),
      done: { kind: "succeed" },
    },
  };
}

/** One `answer` lane per file of `screen`'s result, keyed as given. */
function eachSplit(key: string) {
  return {
    schemaVersion: 1,
    key: "keyed",
    inputSchema,
    start: { to: "screen", args: { request: "run.input.request" } },
    nodes: {
      screen: {
        kind: "step",
        step: "screen",
        next: {
          routes: [
            {
              to: "answer",
              each: { over: "result.files" },
              args: { request: "item" },
            },
          ],
        },
      },
      answer: {
        kind: "step",
        step: "answer",
        conversation: { key },
        next: { routes: [{ to: "done" }] },
      },
      done: { kind: "succeed" },
    },
  };
}

const KEY = "/nodes/answer/conversation/key";

describe("conversation keys", () => {
  test.concurrent("a string ref or a string literal is valid", () => {
    for (const key of ["run.input.threadKey", "input.request"]) {
      const result = validatePipeline(sequential({ key }), steps);
      expect(result.errors).toEqual([]);
      expect(result.warnings).toEqual([]);
    }
    expect(errorsOf(sequential({ key: { value: "nightly" } }), steps)).toEqual(
      [],
    );
  });

  test.concurrent("a ref to a non-string is a type mismatch", () => {
    expectError(errorsOf(sequential({ key: "run.input.count" }), steps), {
      path: KEY,
      code: "type_mismatch",
      message:
        'A conversation key must be a string, but "run.input.count" is number',
    });
  });

  test.concurrent("a non-string literal is a type mismatch", () => {
    expectError(errorsOf(sequential({ key: { value: 7 } }), steps), {
      path: KEY,
      code: "type_mismatch",
      messageIncludes: "must be a string",
    });
  });

  test.concurrent("a ref to an unknown field is reported", () => {
    expectError(errorsOf(sequential({ key: "run.input.thread" }), steps), {
      path: KEY,
      code: "unknown_path",
      hintIncludes: "threadKey",
    });
  });

  test.concurrent("a key can't read result or reach back", () => {
    for (const key of ["result.summary", "nodes.screen.result.safe"]) {
      expectError(errorsOf(sequential({ key }), steps), {
        path: KEY,
        code: "reference_not_allowed",
        message: `"${key}" can't be used in a conversation key`,
      });
    }
  });

  test.concurrent(
    "the document schema rejects a key that isn't a string or literal",
    () => {
      expectError(errorsOf(sequential({ key: 7 }), steps), {
        path: KEY,
        code: "schema",
      });
    },
  );
});

describe("PIPELINE_CONVERSATION_KEY_PARALLEL", () => {
  test.concurrent("steps in sequence with one key don't warn", () => {
    const result = validatePipeline(
      sequential({ key: "run.input.threadKey" }),
      steps,
    );
    expect(result.warnings).toEqual([]);
  });

  test.concurrent("two lanes of an all split with one key warn", () => {
    const result = validatePipeline(
      allSplit("run.input.threadKey", "run.input.threadKey"),
      steps,
    );
    expect(result.ok).toBe(true);
    expect(result.warnings).toEqual([
      {
        code: "PIPELINE_CONVERSATION_KEY_PARALLEL",
        path: "/nodes/right/conversation/key",
        message:
          '"left" and "right" can run in parallel lanes with the same conversation key "run.input.threadKey", so their visits will take turns in one conversation',
        hint: "Give each lane its own key, or run the steps one after the other",
      },
    ]);
  });

  test.concurrent("two lanes with one literal key warn", () => {
    const document = allSplit("run.input.threadKey", "run.input.threadKey");
    const literal = { key: { value: "nightly" } };
    const nodes = {
      ...document.nodes,
      left: { ...document.nodes.left, conversation: literal },
      right: { ...document.nodes.right, conversation: literal },
    };
    const result = validatePipeline({ ...document, nodes }, steps);
    expect(result.errors).toEqual([]);
    expect(result.warnings.map((warning) => warning.path)).toEqual([
      "/nodes/right/conversation/key",
    ]);
  });

  test.concurrent("two lanes with different keys don't warn", () => {
    const result = validatePipeline(
      allSplit("run.input.threadKey", "run.input.request"),
      steps,
    );
    expect(result.warnings).toEqual([]);
  });

  test.concurrent(
    "a step in each item's lane with a run-wide key warns",
    () => {
      const result = validatePipeline(eachSplit("run.input.threadKey"), steps);
      expect(result.ok).toBe(true);
      expect(result.warnings.map((warning) => warning.message)).toEqual([
        '"answer" can run in parallel lanes with itself, keyed by "run.input.threadKey" each time, so its visits will take turns in one conversation',
      ]);
    },
  );

  test.concurrent("a key from the lane's own input doesn't warn", () => {
    const result = validatePipeline(eachSplit("input.request"), steps);
    expect(result.warnings).toEqual([]);
  });
});
