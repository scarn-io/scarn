/**
 * The public types of handles, targets and chains. Each chain method returns
 * a type that only has the methods allowed next (see the chain grammar in
 * `docs/plans/pipeline-ts-sdk.md`), so an unfinished or misordered chain is
 * a type error rather than a build error.
 */
import type { AutomationTarget, EventWorkItem } from "../automations/types";
import type {
  AutomationScope,
  AutomationSubject,
} from "../contracts/automation-document";
import type {
  BUILT_IN_ERRORS,
  ToleratedFailures,
  WAIT_ERRORS,
} from "../contracts/pipeline-document";
import type { EnvironmentHandleBase } from "../definitions/environments/define-environment";
import type { EnvRecord } from "../definitions/steps/env";
import type { StepRef } from "../definitions/steps/step-ref";
import type { Condition } from "./condition-data";
import type {
  Args,
  ErrorValue,
  JsonLiteral,
  Placeholder,
  Ref,
  UntypedPlaceholder,
} from "./ref-types";

export declare const targetBrand: unique symbol;
export declare const eachBrand: unique symbol;
export declare const partialBrand: unique symbol;
export declare const chainBrand: unique symbol;
export declare const terminalBrand: unique symbol;

export type BuiltInError = (typeof BUILT_IN_ERRORS)[number];
export type WaitError = (typeof WAIT_ERRORS)[number];

/** "Go to this node with these args". */
export interface Target {
  readonly [targetBrand]: true;
}

/** An `each`: start one lane per item. Only valid as a `next` target. */
export interface EachTarget {
  readonly [eachBrand]: true;
}

/**
 * "End this lane by contributing these args to the merge node": from
 * `handle.partial(args)`. Only valid as a `next` target inside a lane.
 */
export interface PartialTarget {
  readonly [partialBrand]: true;
}

/** A finished chain, for a pipeline's `flow`. */
export interface FlowChain {
  readonly [chainBrand]: "flow";
}

type NoKeys = Record<never, never>;

/** The args a node is called with; anything goes when its input is untyped. */
export type CallArgs<I> = unknown extends I
  ? Readonly<Record<string, Ref<unknown> | JsonLiteral>>
  : Args<I>;

/** Calling a handle: args are optional only when the input has no required keys. */
export type Call<I> = NoKeys extends I
  ? (args?: CallArgs<I>) => Target
  : (args: CallArgs<I>) => Target;

/**
 * A step called with its args. In a pipeline it's a target; in an
 * automation rule, `.on(r.workItem | r.child)` picks the work item its Task
 * is for.
 */
export interface StepTarget extends Target {
  on(
    workItem: EventWorkItem<AutomationSubject>,
  ): AutomationTarget<AutomationScope>;
}

/** Calling a step handle: like `Call`, but the target also has `.on(...)`. */
export type StepCall<I> = NoKeys extends I
  ? (args?: CallArgs<I>) => StepTarget
  : (args: CallArgs<I>) => StepTarget;

/** A bare handle is a target only when its input has no required keys. */
export interface Bare<I> {
  readonly [targetBrand]: NoKeys extends I ? true : false;
}

/** Anything `r.node(...)` can reach back to: a step or wait handle. */
export interface NodeHandle<I, R> {
  readonly __input: I;
  readonly __result: R;
}

export interface NodeValues<I, R> {
  readonly result: Placeholder<R>;
  readonly input: Placeholder<I>;
}

/** The pipeline run. `input` is the input it was started with, as `run.input`. */
export interface PipelineRun<I> {
  readonly input: Placeholder<I>;
}

export interface Reach {
  /** An earlier node's values, as `nodes.<id>.result` / `nodes.<id>.input`. */
  node<I, R>(handle: NodeHandle<I, R>): NodeValues<I, R>;
}

/** `r` in the callbacks of `.next(...)`. */
export interface NextContext<I, R> extends Reach, NodeValues<I, R> {}

/** `r` in `.catch`: the error and the input, but no result. */
export interface CatchContext<I> extends Reach {
  readonly error: Placeholder<ErrorValue>;
  readonly input: Placeholder<I>;
}

export type NextTarget = Target | EachTarget | PartialTarget;

/** A target, or a callback receiving `r` that returns one. */
export type TargetArg<C, T> = T | ((r: C) => T);

/** One route of `.next({ routes })`: taken when `when` matches (or always, with no `when`). */
export interface NextRoute<C> {
  when?: (r: C) => Condition;
  to: TargetArg<C, NextTarget>;
  /** Names the route for the people and tools that pick it; unique within one `.next(...)`. */
  label?: string;
  /** Lets a person overrule a visit onto this route. */
  overridable?: true;
}

/** `otherwise` with a `label` or `overridable`. */
export interface OtherwiseRoute<C> {
  to: TargetArg<C, NextTarget>;
  label?: string;
  overridable?: true;
}

/**
 * The routes of `.next(...)`. In `"first"` mode (the default) the first
 * matching route is taken; in `"all"` mode every matching route is taken,
 * each as a lane.
 */
export interface NextOptions<C> {
  match?: "first" | "all";
  routes: readonly [NextRoute<C>, ...NextRoute<C>[]];
  /** Taken when no route with a `when` matched. With nothing taken, the path ends there. */
  otherwise?: TargetArg<C, NextTarget> | OtherwiseRoute<C>;
  /** Makes every route overridable, except routes without `when` in `"all"` mode. */
  overridable?: true;
}

export interface Routable<C, Out> {
  /** Where to go next: one target, or routes with conditions. Ends the chain. */
  next(target: TargetArg<C, NextTarget> | NextOptions<C>): Out;
}

/** `.partial(args)` on a step or wait handle: a merge target taking some of the node's args. */
export interface Mergeable<I> {
  partial(args: Partial<CallArgs<I>>): PartialTarget;
}

/** The options of `each`. */
export interface EachOptions {
  maxConcurrency?: number;
  /** How many lanes may fail before the run (or enclosing lane) fails. Defaults to `{ count: 0 }`. */
  toleratedFailures?: ToleratedFailures;
}

type ErrorList<E extends string> = readonly [E, ...E[]];

/**
 * `r` in a step's `conversation` callback: the run, and the step's own
 * input. A step is declared apart from the pipeline, so `r.run.input` is
 * untyped here; the build types it against the pipeline's `input`.
 */
export interface ConversationKeyContext<I> {
  readonly run: { readonly input: UntypedPlaceholder };
  readonly input: Placeholder<I>;
}

/**
 * A conversation key: a string, a ref to one, or a callback receiving `r`
 * that returns either. The callback may return `undefined` in the types
 * only, so `r.run.input["threadKey"]` (an index-signature read) fits; a
 * placeholder read is never `undefined` at build time.
 */
export type ConversationKey<I> =
  | string
  | Ref<string>
  | ((r: ConversationKeyContext<I>) => Ref<string> | string | undefined);

/**
 * A named environment a node may run its step in: its name, or a
 * `defineEnvironment` handle with every required input bound. When the step's
 * prompt reads `{{env.X}}`, the environment must declare `X`; the worker
 * fails the step before it starts when it doesn't.
 */
export type NodeEnvironmentSetting =
  | string
  | EnvironmentHandleBase<EnvRecord, true>;

export interface StepSettings<I = unknown> {
  title?: string;
  timeoutSeconds?: number;
  heartbeatSeconds?: number;
  maxRuns?: number;
  maxTurns?: number;
  /**
   * Names the conversation the step's Tasks write to, by a project-scoped
   * key. Visits with the same key, in this run or another, share one
   * conversation and take turns in it; a visit resumes the newest session
   * its step left there.
   */
  conversation?: ConversationKey<I>;
  /**
   * Runs the step's Tasks in this named environment, with its bindings in
   * place of the step's own, named, inline or the repo default (ADR 0039).
   */
  environment?: NodeEnvironmentSetting;
}

export interface WaitSettings {
  title?: string;
  maxRuns?: number;
}

export interface RetryOptions<E extends string> {
  on: ErrorList<BuiltInError | E>;
  /** Total attempts per turn, including the first; `1` never retries. */
  maxAttempts: number;
}

export interface StepAfterCatch<I, R, E extends string> extends Routable<
  NextContext<I, R>,
  FlowChain
> {
  catch(
    on: ErrorList<BuiltInError | E>,
    target: TargetArg<CatchContext<I>, Target>,
  ): StepAfterCatch<I, R, E>;
}

export interface StepAfterRetry<I, R, E extends string> extends StepAfterCatch<
  I,
  R,
  E
> {
  retry(options: RetryOptions<E>): StepAfterRetry<I, R, E>;
}

export interface StepChain<I, R, E extends string> extends StepAfterRetry<
  I,
  R,
  E
> {
  settings(settings: StepSettings<I>): StepAfterRetry<I, R, E>;
}

/** A step in a pipeline: callable as a target, and the start of its chain. */
export type PipelineStep<I, R, E extends string = string> = StepCall<I> &
  Bare<I> &
  StepRef<I, R, E> &
  StepChain<I, R, E> &
  Mergeable<I> & {
    /** The same step as a second node, with id `id`. */
    as(id: string): PipelineStep<I, R, E>;
  };

export interface WaitAfterCatch<I, R> extends Routable<
  NextContext<I, R>,
  FlowChain
> {
  catch(
    on: ErrorList<WaitError>,
    target: TargetArg<CatchContext<I>, Target>,
  ): WaitAfterCatch<I, R>;
}

export interface WaitChain<I, R> extends WaitAfterCatch<I, R> {
  settings(settings: WaitSettings): WaitAfterCatch<I, R>;
}

/** A `decision` or `reply` wait node. */
export type WaitHandle<I, R> = Call<I> &
  Bare<I> &
  NodeHandle<I, R> &
  WaitChain<I, R> &
  Mergeable<I>;

/**
 * `r` in a `succeed` args callback. A succeed node is declared apart from
 * the transitions into it, so its refs are untyped here; the build types
 * them against the pipeline's `output`. `result` exists after a step or
 * wait, `error` in a `catch`.
 */
export interface SucceedContext extends Reach {
  readonly result: UntypedPlaceholder;
  readonly input: UntypedPlaceholder;
  readonly error: Placeholder<ErrorValue>;
}

/** A `succeed` node's args, the run's output: an args object, or a callback returning one. */
export type SucceedArgs<O = unknown> =
  OutputArgs<O> | ((r: SucceedContext) => OutputArgs<O>);

/** Output args: typed by `O` when given, otherwise any refs and literals, checked by the build. */
type OutputArgs<O> = unknown extends O
  ? Readonly<Record<string, Ref<unknown> | JsonLiteral | undefined>>
  : Args<O>;

/** A `succeed` or `fail` node: a target with no chain. */
export interface Terminal extends Target {
  readonly [terminalBrand]: true;
}

/** The result of a `decision` wait: the chosen action's key, and the person's text or null. */
export interface DecisionResult<K extends string = string> {
  action: K;
  body: string | null;
}

export interface ReplyInput {
  questions: string[];
}

export interface ReplyResult {
  replied: boolean;
  body: string | null;
  commentId: string | null;
}

/** The result of a conversation step: a step with no result schema. */
export interface ConversationResult {
  conversationId: string;
  summary: string;
}

/** One MCP content block (`text`, `image`, `resource`, …) as the server sent it. */
export interface McpContentBlock {
  type: string;
  [key: string]: unknown;
}

/** The result of an MCP tool step whose tool declares no output schema. */
export interface McpToolContentResult {
  content: McpContentBlock[];
  structuredContent: Record<string, unknown> | null;
}
