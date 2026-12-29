/**
 * The pipeline language: what a pipeline document is (`./document`), and the
 * logic that works on documents: the validator, the condition evaluator, the
 * reference resolver and the graph helpers.
 */
export * from "./document";
export * from "./conditions/evaluate";
export * from "./references/parse";
export * from "./references/resolve";
export * from "./validate/types";
export { validatePipeline, type ValidationResult } from "./validate/validate";
export { validateRunInput, type RunInputProblem } from "./validate/run-input";
export {
  validateRunOutput,
  type RunOutputProblem,
} from "./validate/run-output";
export {
  buildGraph,
  checkReachBacks,
  dominates,
  dominatorsOf,
  isPrefix,
  reachableFrom,
  type Edge,
  type PipelineGraph,
  type ReachBack,
} from "./validate/graph";
export {
  allSplitIdOf,
  analyzeSplits,
  routeIdOf,
  splitIdOf,
  type Merge,
  type MergeField,
  type Split,
  type SplitAnalysis,
} from "./validate/splits";
