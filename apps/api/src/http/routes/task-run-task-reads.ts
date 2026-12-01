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
 * The Task reads a running Chat's agent makes through `scarn-get-task` and
 * `scarn-get-task-transcript`. The claim token is the credential, so these
 * take no session; the Chat's starter must hold `executions:read`.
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
            "Reads a Task in the running Chat's project for its agent: the Task's name, status, previous Task and work item, and each run (oldest first) with its status, reason, result, safe error, work branch and conversation messages, plus messages no run has received yet. Only a Chat's run may call this (else 403 `TASK_RUN_NOT_A_CHAT`), and the user who started the Chat must hold `executions:read`. A Task outside the Chat's project is 404. Authorized by a live claim token alone; no session.",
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
            "Reads every log line of one run (by `runNumber`) of a Task in the running Chat's project, under the same rule as `readTaskRunTask`: the archive once the run has ended, metered as a log read, else the live feed. Returns `kind: \"unavailable\"` with a code and message, not an error, when the org's read quota is used up or the run's archive doesn't exist. Authorized by a live claim token alone; no session.",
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
              orgRepo: appContext.orgRepo,
              usageMeterRepo: appContext.usageMeterRepo,
              domainEventDispatcher: appContext.domainEventDispatcher,
              logger: appContext.logger,
            },
          ),
        ),
    );
};
