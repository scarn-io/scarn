import { Elysia } from "elysia";
import type { AppContext } from "@scarn/core/lib/di";
import { Result } from "@scarn/core/lib/result";
import { readTaskRunTask } from "@scarn/core/tasks/task-run/application/read-task-run-task";
import { readTaskRunTaskLog } from "@scarn/core/tasks/task-run/application/read-task-run-task-log";
import {
  readTaskRunTaskInputSchema,
  readTaskRunTaskLogInputSchema,
  taskRunTaskLogSchema,
  taskRunTaskSchema,
} from "@scarn/core/tasks/task-run/contracts/task-run-contracts";
import { apiErrorResponseSchema } from "../../contracts";
import { stdErrors, taskRunIdParamsSchema } from "./task-run-route-helpers";
import { responseSchemas } from "../response-schemas";

/**
 * The Task reads a run's agent makes through `scarn-get-task` and
 * `scarn-get-task-transcript`. The claim token is the credential, so these
 * take no session; the run's claimer must hold `executions:read`.
 */
export const createTaskRunTaskReadRoutes = (appContext: AppContext) => {
  const accessDeps = {
    taskRunRepo: appContext.taskRunRepo,
    taskRepo: appContext.taskRepo,
    timeProvider: appContext.timeProvider,
    createUserAuthorizationService: appContext.createUserAuthorizationService,
  };
  return new Elysia()
    .post(
      "/task-runs/:taskRunId/task-reads",
      {
        params: taskRunIdParamsSchema,
        body: readTaskRunTaskInputSchema,
        response: responseSchemas({
          200: taskRunTaskSchema,
          404: apiErrorResponseSchema,
          409: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "readTaskRunTask",
          tags: ["TaskRuns"],
          description:
            "Reads a Task in the running run's project for its agent: the Task's name, status, previous Task and work item, and each run (oldest first) with its turn, attempt, status, result, safe error, work branch and conversation messages, plus messages no run has received yet. Any Task's run may call this; the user who claimed the run must hold `executions:read`. A Task outside the run's project is 404. Authorized by a live claim token alone; no session.",
        },
      },
      async ({ params, body }) =>
        Result.unwrap(
          await readTaskRunTask(
            taskRunIdParamsSchema.parse(params).taskRunId,
            readTaskRunTaskInputSchema.parse(body),
            {
              ...accessDeps,
              conversationRepo: appContext.conversationRepo,
              usernameReader: appContext.usernameReader,
            },
          ),
        ),
    )
    .post(
      "/task-runs/:taskRunId/task-log-reads",
      {
        params: taskRunIdParamsSchema,
        body: readTaskRunTaskLogInputSchema,
        response: responseSchemas({
          200: taskRunTaskLogSchema,
          404: apiErrorResponseSchema,
          409: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "readTaskRunTaskLog",
          tags: ["TaskRuns"],
          description:
            "Reads every log line of one run (by `turn` and `attempt`) of a Task in the running run's project, under the same rule as `readTaskRunTask`: the archive once the run has ended, metered as a log read, else the live feed. Returns `kind: \"unavailable\"` with a code and message, not an error, when the org's read quota is used up or the run's archive doesn't exist. Authorized by a live claim token alone; no session.",
        },
      },
      async ({ params, body }) =>
        Result.unwrap(
          await readTaskRunTaskLog(
            taskRunIdParamsSchema.parse(params).taskRunId,
            readTaskRunTaskLogInputSchema.parse(body),
            {
              ...accessDeps,
              taskRunRepo: appContext.taskRunRepo,
              logFeedStore: appContext.logFeedStore,
              objectStore: appContext.objectStore,
              usageMeterRepo: appContext.usageMeterRepo,
              domainEventDispatcher: appContext.domainEventDispatcher,
              logger: appContext.logger,
            },
          ),
        ),
    );
};
