/**
 * `definePipeline`: runs the authoring callbacks once, with placeholders, and
 * compiles the result to a pipeline JSON document. It doesn't validate the
 * document (that's `validatePipeline` in `@scarn/shared-core/pipelines`);
 * it reports what only the TS source can show, and throws
 * `PipelineBuildError` when anything is wrong.
 */
import { TAG } from "../brands";
import { toJSONSchema, type $ZodType } from "zod/v4/core";
import { pipelineCall, pipelineOn } from "../automations/targets";
import type {
  AutomationTarget,
  EventWorkItem,
  PipelineCall,
} from "../automations/types";
import type {
  AutomationScope,
  AutomationSubject,
} from "../contracts/automation-document";
import type {
  JsonSchemaObject,
  PipelineDocument,
  StepCatalog,
} from "../contracts/pipeline-document";
import { compileTransition, wireChain } from "./compile-chain";
import {
  checkDecisionActions,
  checkReachable,
  checkReaches,
  checkUnusedReads,
  unusedChainWarnings,
} from "./compile-checks";
import { newState, type CompileState, type PlacedNode } from "./compile-state";
import { makeRun } from "./context";
import { PipelineBuildError, type BuildIssue } from "./errors";
import { withTracker } from "./refs";
import { stepSourceOf } from "./registry";
import { captureSite, type SourceSite } from "./source";
import type { CallArgs, FlowChain, PipelineRun, Target } from "./types";

/** A zod schema, typed by its output. */
interface Schema<T> {
  readonly _output: T;
}

export interface PipelineConfig<
  I = Record<never, never>,
  O = Record<string, unknown>,
> {
  key: string;
  title?: string;
  /**
   * The input a run is started with, read as `run.input.*`. Omitted means
   * the pipeline takes no input (`{}`).
   */
  input?: Schema<I>;
  /**
   * The run's output: what its `succeed` nodes produce from their args.
   * With it, every `succeed` the run can reach needs args; omitted means
   * the run has no output and `succeed` takes none.
   */
  output?: Schema<O>;
  /** The first node: a target, or a callback receiving the run. Only `run.input` and literals are available here. */
  start: Target | ((run: PipelineRun<I>) => Target);
  /** The chains, or a callback receiving the run, so chain callbacks can read `run.input`. */
  flow: readonly FlowChain[] | ((run: PipelineRun<I>) => readonly FlowChain[]);
}

/** What `definePipeline` returns: the compiled document and what the build needs. */
export interface PipelineDefinition {
  readonly [TAG]: "pipeline_document";
  readonly key: string;
  readonly document: PipelineDocument;
  /** TS source sites by JSON pointer (`/nodes/fix/next/routes/0`), for error messages. */
  readonly sourceMap: Readonly<Record<string, SourceSite>>;
  /** The local steps' contracts, by step key. `stepRef` steps aren't in it. */
  readonly steps: StepCatalog;
  /** Problems that don't stop the build, such as chains left out of `flow`. */
  readonly warnings: readonly BuildIssue[];
  /**
   * The step handles behind the local steps, each once (non-enumerable).
   * Push publishes them alongside the exported steps.
   */
  readonly localSteps: readonly object[];
  /**
   * In an automation rule: a run of this pipeline for `workItem`
   * (`r.workItem` or `r.child`). The bare pipeline runs for `r.workItem`.
   */
  on(
    workItem: EventWorkItem<AutomationSubject>,
  ): AutomationTarget<AutomationScope>;
}

export declare const barePipelineBrand: unique symbol;

type NoKeys = Record<never, never>;

/**
 * What `definePipeline` returns: the definition, callable with the
 * pipeline's input. In an automation rule, `triage({ ... })` starts a run
 * with that input, and `.on(r.workItem)` starts it for a work item. The bare
 * pipeline is a target too when its input has no required keys.
 */
export type Pipeline<I = NoKeys> = PipelineDefinition &
  (NoKeys extends I
    ? (args?: CallArgs<I>) => PipelineCall
    : (args: CallArgs<I>) => PipelineCall) & {
    readonly [barePipelineBrand]: NoKeys extends I ? true : false;
  };

function nodeJson(placed: PlacedNode): Record<string, unknown> {
  const def = placed.def;
  const settings = placed.chain?.settings ?? {};
  const title = settings.title ?? ("title" in def ? def.title : undefined);
  const head: Record<string, unknown> = { kind: def.kind };
  if (title !== undefined) {
    head["title"] = title;
  }
  if (def.kind === "step") {
    head["step"] = def.step;
  } else if (def.kind === "wait") {
    head["for"] = def.for;
    if (def.actions !== null) {
      head["actions"] = def.actions.map((action) => ({ ...action }));
    }
  } else if (def.kind === "fail") {
    if (def.error !== undefined) head["error"] = def.error;
    if (def.cause !== undefined) head["cause"] = def.cause;
  }
  for (const [key, value] of Object.entries(settings)) {
    if (key !== "title" && key !== "conversation" && value !== undefined) {
      head[key] = value;
    }
  }
  return { ...head, ...placed.json };
}

/**
 * Steps and waits in the order they're first reached, then terminals in the
 * order their handles were created, so declaring terminals up front controls
 * where they appear.
 */
function orderedNodes(state: CompileState): [string, PlacedNode][] {
  const entries = [...state.nodes];
  const seq = ([, placed]: [string, PlacedNode]) =>
    placed.def.kind === "succeed" || placed.def.kind === "fail"
      ? placed.def.seq
      : -1;
  return [
    ...entries.filter((entry) => seq(entry) < 0),
    ...entries
      .filter((entry) => seq(entry) >= 0)
      .sort((a, b) => seq(a) - seq(b)),
  ];
}

function stepCatalog(state: CompileState): StepCatalog {
  const steps: Record<string, StepCatalog[string]> = {};
  for (const { def } of state.nodes.values()) {
    if (def.kind === "step" && def.local) {
      steps[def.step] = {
        inputSchema: def.inputSchema ?? true,
        resultSchema: def.conversation ? null : (def.resultSchema ?? true),
        errors: [...def.errors],
        sideEffects: def.sideEffects,
      };
    }
  }
  return steps;
}

/** The step handles behind the local step nodes, each once. */
function localStepSources(state: CompileState): object[] {
  const sources = new Set<object>();
  for (const { def } of state.nodes.values()) {
    if (def.kind !== "step" || !def.local) continue;
    const source = stepSourceOf(def);
    if (source !== undefined) sources.add(source);
  }
  return [...sources];
}

function schemaJson<T>(
  schema: Schema<T> | undefined,
): JsonSchemaObject | undefined {
  return schema === undefined
    ? undefined
    : (toJSONSchema(schema as unknown as $ZodType) as JsonSchemaObject);
}

function compile<I, O>(
  config: PipelineConfig<I, O>,
  site: SourceSite | null,
): PipelineDefinition {
  const inputSchema = schemaJson(config.input);
  const outputSchema = schemaJson(config.output);
  const run = makeRun(inputSchema);
  const state = newState(run);
  const start = withTracker(state.tracker, () => {
    const transition = compileTransition(
      state,
      config.start,
      run,
      ["start"],
      site,
      "start",
    );
    const flow =
      typeof config.flow === "function"
        ? config.flow(run as PipelineRun<I>)
        : config.flow;
    for (const chain of flow) {
      wireChain(state, chain, site);
    }
    return transition;
  });
  checkReachable(
    state,
    typeof start?.["to"] === "string" ? start["to"] : undefined,
  );
  checkDecisionActions(state);
  checkReaches(state);
  checkUnusedReads(state);
  const warnings = unusedChainWarnings(state);
  if (state.issues.length > 0 || start === undefined) {
    throw new PipelineBuildError(config.key, state.issues);
  }
  const nodes: Record<string, unknown> = {};
  for (const [id, placed] of orderedNodes(state)) {
    nodes[id] = nodeJson(placed);
  }
  const document = {
    schemaVersion: 1,
    key: config.key,
    ...(config.title === undefined ? {} : { title: config.title }),
    ...(inputSchema === undefined ? {} : { inputSchema }),
    ...(outputSchema === undefined ? {} : { outputSchema }),
    start,
    nodes,
  } as PipelineDocument;
  const definition = Object.assign(pipelineCall(config.key), {
    [TAG]: "pipeline_document",
    key: config.key,
    document,
    sourceMap: {
      "": site ?? { file: "<unknown>", line: 0, column: 0 },
      ...state.sourceMap,
    },
    steps: stepCatalog(state),
    warnings,
  } as const);
  Object.defineProperties(definition, {
    on: { value: pipelineOn(config.key, undefined), enumerable: false },
    localSteps: { value: localStepSources(state), enumerable: false },
  });
  return definition as unknown as PipelineDefinition;
}

/** Compiles a pipeline to its JSON document. Throws `PipelineBuildError`. */
export function definePipeline<I = NoKeys, O = Record<string, unknown>>(
  config: PipelineConfig<I, O>,
): Pipeline<I> {
  return compile(config, captureSite()) as Pipeline<I>;
}
