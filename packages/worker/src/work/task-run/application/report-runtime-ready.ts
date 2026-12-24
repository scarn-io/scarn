import type {
  ProjectWorkLogger,
  TaskRunWorkerClaim,
  TaskRunWorkerClient,
} from "../contracts/process-project-work-types";

/**
 * Tells the server the run's runtime is up, so it can record start time
 * (`runtime_ready_at − claimed_at`). Best effort: one retry, then a logged
 * warning. Never rejects, so callers start it with `void` and move on; the
 * promise is returned for tests.
 */
export async function reportRuntimeReady(input: {
  client: Pick<TaskRunWorkerClient, "markTaskRunRuntimeReady">;
  claim: Pick<TaskRunWorkerClaim, "task" | "claimToken">;
  logger: ProjectWorkLogger;
}): Promise<void> {
  const request = {
    taskRunId: input.claim.task.id,
    claimToken: input.claim.claimToken,
  };
  let lastError: unknown;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      await input.client.markTaskRunRuntimeReady(request);
      return;
    } catch (error) {
      lastError = error;
    }
  }
  input.logger.log(
    "step",
    "Could not report the runtime as ready; the run continues",
    { taskRunId: request.taskRunId, error: lastError },
  );
}
