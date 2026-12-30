import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";

/** Where a run's Task sits in a pipeline run. */
export type TaskRunPipelineStep = {
  pipelineRunId: UuidV7;
  /** The node in the pipeline graph, which may differ from its step's key. */
  nodeId: string;
  /**
   * The step key the Task was queued for; null when the node isn't a step.
   * The worker uses the key to find a code step's function in its module.
   */
  stepKey: string | null;
};

/**
 * The pipeline step a run's Task was queued for, when something outside
 * `tasks/` created it from a step (a pipeline visit). Standalone Tasks have
 * none.
 */
export type TaskRunStepKeyReader = {
  loadPipelineStep(taskRunId: UuidV7): Promise<TaskRunPipelineStep | null>;
};
