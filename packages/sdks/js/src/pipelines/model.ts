/**
 * The run-time data behind handles, targets and chains. Every value is
 * immutable once created; chain methods return new chains.
 */
import type {
  DecisionAction,
  JsonSchema,
  NodeEnvironment,
  ToleratedFailures,
} from "../contracts/pipeline-document";
import type { RefData } from "./refs";
import { captureSite, type SourceSite } from "./source";

/** One node of the document, as described by its handle. */
export type NodeDef =
  | {
      readonly kind: "step";
      readonly id: string;
      readonly step: string;
      /** False for `stepRef` steps, which only the server catalog knows. */
      readonly local: boolean;
      readonly inputSchema: JsonSchema | null;
      readonly resultSchema: JsonSchema | null;
      /** A local agent step with no result schema: its result is `CONVERSATION_RESULT_SCHEMA`. */
      readonly conversation: boolean;
      readonly errors: readonly string[];
      /** See `stepHasSideEffects`; only meaningful for local steps. */
      readonly sideEffects: boolean;
      /** Whether the step declares `turns`; null for `stepRef` steps, which the server checks. */
      readonly turns: boolean | null;
      readonly site: SourceSite | null;
    }
  | {
      readonly kind: "wait";
      readonly id: string;
      readonly for: "decision" | "reply";
      /** A decision wait's actions, in button order; null on other waits. */
      readonly actions: readonly DecisionAction[] | null;
      readonly inputSchema: JsonSchema | null;
      readonly resultSchema: JsonSchema;
      readonly site: SourceSite | null;
    }
  | {
      readonly kind: "succeed";
      readonly id: string;
      /** Creation order; terminals are emitted after other nodes, in this order. */
      readonly seq: number;
      readonly title?: string;
      /**
       * The run's output: args compiled onto every transition into the node,
       * or a callback receiving each transition's `r` that returns them.
       */
      readonly args: SucceedArgsSpec | undefined;
      readonly site: SourceSite | null;
    }
  | {
      readonly kind: "fail";
      readonly id: string;
      readonly seq: number;
      readonly title?: string;
      readonly error?: string;
      readonly cause?: string;
      readonly site: SourceSite | null;
    };

/** Author-written args, before compiling: refs and literals by name. */
export type RawArgs = Readonly<
  Record<string, object | string | number | boolean | null | undefined>
>;

/** A succeed node's args as written: an args object, or a callback returning one. */
export type SucceedArgsSpec = RawArgs | ((r: object) => RawArgs);

export interface EachData {
  readonly over: RefData;
  readonly maxConcurrency: number | undefined;
  readonly toleratedFailures: ToleratedFailures | undefined;
  /** The lane's first target, from the item. */
  readonly start: (item: object) => object;
  readonly site: SourceSite | null;
}

/**
 * "Go to this node with these args", from calling a handle; `partial` when
 * it's from `handle.partial(args)` and ends a lane at a merge.
 */
export interface TargetData {
  readonly node: NodeDef;
  readonly args: RawArgs | undefined;
  readonly site: SourceSite | null;
  readonly partial?: true;
}

export interface NodeSettings {
  title?: string;
  timeoutSeconds?: number;
  heartbeatSeconds?: number;
  maxRuns?: number;
  maxTurns?: number;
  /** A conversation key as written: a string, a ref, or a callback receiving `r` that returns either. */
  conversation?: object | string;
  /** Compiled by `.settings()` to the document's shape, so no handle reaches the node. */
  environment?: NodeEnvironment;
}

/** A target as written: a target value, a bare handle, an `each`, or a callback returning one. */
export type TargetSpec = object;

export interface CatchData {
  readonly on: readonly string[];
  readonly target: TargetSpec;
  readonly site: SourceSite | null;
}

/** A route's target with its `label` and `overridable` flag. */
export interface OtherwiseData {
  readonly target: TargetSpec;
  readonly label: string | undefined;
  readonly overridable: true | undefined;
}

export interface RouteData extends OtherwiseData {
  readonly when: ((r: object) => object) | undefined;
}

/** The `.next(...)` call: its routes, `otherwise`, match mode and `overridable`. */
export interface NextData {
  readonly match: "first" | "all" | undefined;
  readonly routes: readonly RouteData[];
  readonly otherwise: OtherwiseData | undefined;
  readonly overridable: true | undefined;
  readonly site: SourceSite | null;
}

export interface ChainData {
  readonly node: NodeDef;
  readonly settings: NodeSettings;
  readonly retry: readonly { on: readonly string[]; maxAttempts: number }[];
  readonly catch: readonly CatchData[];
  /** Set once `.next(...)` ends the chain. */
  readonly next: NextData | undefined;
  readonly site: SourceSite | null;
}

export function emptyChain(node: NodeDef): ChainData {
  return {
    node,
    settings: {},
    retry: [],
    catch: [],
    next: undefined,
    site: captureSite(),
  };
}
