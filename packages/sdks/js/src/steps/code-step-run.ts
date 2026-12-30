/**
 * Which run a code step is in: `context.run`. Every field is null when the
 * server is too old to send them.
 */
export type CodeStepRun = {
  /** The Task's id, which every retry of the step shares. */
  taskId: string | null;
  /** The pipeline run the step belongs to; null for a standalone Task. */
  pipelineRunId: string | null;
  /** The step's node in the pipeline; null for a standalone Task. */
  nodeId: string | null;
  /**
   * The absolute URL of the run's page in the web app: the pipeline run
   * focused on this step, or the Task's own page. Retries keep the same link.
   * Null when the server can't build one, such as when it has no base URL
   * configured.
   */
  taskRunUrl: string | null;
};

/** `context.run` when nothing says which run the step is in. */
export const UNKNOWN_CODE_STEP_RUN: CodeStepRun = {
  taskId: null,
  pipelineRunId: null,
  nodeId: null,
  taskRunUrl: null,
};
