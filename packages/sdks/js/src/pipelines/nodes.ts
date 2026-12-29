/**
 * Nodes that aren't step definitions: `decision` and `reply` waits, the
 * `succeed` / `fail` terminals, and `stepRef` for server-only steps.
 */
import { TAG } from "../brands";
import { toJSONSchema, type $ZodType } from "zod/v4/core";
import {
  decisionResultSchema,
  REPLY_INPUT_SCHEMA,
  REPLY_RESULT_SCHEMA,
} from "./built-ins";
import type { DecisionAction } from "../generated/types.gen";
import type { DecisionBody } from "./document-types";
import type { JsonSchema } from "../json";
import { bareStepHandle, waitHandle } from "./handles";
import type { SucceedArgsSpec } from "./model";
import { registerNode, registerTarget } from "./registry";
import { captureSite } from "./source";
import type {
  DecisionResult,
  PipelineStep,
  ReplyInput,
  ReplyResult,
  SucceedArgs,
  Terminal,
  WaitHandle,
} from "./types";
import { brand } from "../typed-values";

/** A zod schema, typed by its output. */
type Schema<T> = {
  readonly _output: T;
};

function inputSchemaJson<I>(input: Schema<I> | undefined): JsonSchema | null {
  return input === undefined
    ? null
    : (toJSONSchema(input as unknown as $ZodType) as Record<string, unknown>);
}

/** One action of a `decision` wait: its button label, and whether it needs a body. */
export type DecisionActionOptions = {
  label: string;
  /** Defaults to `"optional"`. */
  body?: DecisionBody;
};

/**
 * A wait for a decision: the person picks one of `actions` (buttons in key
 * order) and can write a body. The result is `{ action, body }`, with
 * `action` one of the keys of `actions`. `input` is what's being decided
 * about; it types the args and `r.input`.
 */
export function decision<
  I = Record<string, unknown>,
  const A extends Record<string, DecisionActionOptions> = Record<
    string,
    DecisionActionOptions
  >,
>(
  id: string,
  options: { input?: Schema<I>; actions: A },
): WaitHandle<I, DecisionResult<Extract<keyof A, string>>> {
  const actions: DecisionAction[] = Object.entries(options.actions).map(
    ([key, action]) => ({
      key,
      label: action.label,
      body: action.body ?? "optional",
    }),
  );
  return waitHandle({
    kind: "wait",
    id,
    for: "decision",
    actions,
    inputSchema: inputSchemaJson(options.input),
    resultSchema: decisionResultSchema(actions),
    site: captureSite(),
  }) as WaitHandle<I, DecisionResult<Extract<keyof A, string>>>;
}

/**
 * A wait for a reply to questions posted on the work item. Every transition
 * into it passes `questions: string[]`; `{ questions: [] }` asks the default
 * question.
 */
export function reply(id: string): WaitHandle<ReplyInput, ReplyResult> {
  return waitHandle({
    kind: "wait",
    id,
    for: "reply",
    actions: null,
    inputSchema: {
      type: "object",
      properties: { questions: REPLY_INPUT_SCHEMA },
      required: ["questions"],
    },
    resultSchema: REPLY_RESULT_SCHEMA,
    site: captureSite(),
  }) as WaitHandle<ReplyInput, ReplyResult>;
}

let terminalSeq = 0;

function terminal(node: Parameters<typeof registerNode>[1]): Terminal {
  const value = Object.freeze({ [TAG]: "pipeline_target", to: node.id });
  registerNode(value, node);
  return brand<Terminal>(
    registerTarget(value, { node, args: undefined, site: node.site }),
  );
}

/**
 * Ends the run (or, inside a lane, that lane) successfully. When the
 * pipeline declares `output`, `args` are the run's output: an object of
 * refs and literals, or a callback receiving the `r` of each transition
 * into the node (`r.result`, `r.input` and `r.node(...)` after a step or
 * wait, `r.error` and `r.input` in a `catch`) that returns one. Read
 * `run.input` from the `flow` callback's `run`. Without `output`, pass no
 * args.
 */
export function succeed<O = unknown>(
  id: string,
  args?: SucceedArgs<NoInfer<O>>,
  options: { title?: string } = {},
): Terminal {
  return terminal({
    kind: "succeed",
    id,
    seq: terminalSeq++,
    ...(options.title === undefined ? {} : { title: options.title }),
    args: args as SucceedArgsSpec | undefined,
    site: captureSite(),
  });
}

/** Ends the run (or, inside a lane, that lane) as failed. */
export function fail(
  id: string,
  options: { error?: string; cause?: string; title?: string } = {},
): Terminal {
  return terminal({
    kind: "fail",
    id,
    seq: terminalSeq++,
    ...(options.title === undefined ? {} : { title: options.title }),
    ...(options.error === undefined ? {} : { error: options.error }),
    ...(options.cause === undefined ? {} : { cause: options.cause }),
    site: captureSite(),
  });
}

/**
 * A step that exists only on the server. Untyped unless you pass type
 * arguments; the build validates it against the server catalog.
 */
export function stepRef<
  TInput = unknown,
  TResult = unknown,
  TErrors extends string = string,
>(key: string): PipelineStep<TInput, TResult, TErrors> {
  return bareStepHandle(
    { key, inputSchemaJson: null, resultSchemaJson: null, errors: [] },
    false,
  ) as PipelineStep<TInput, TResult, TErrors>;
}
