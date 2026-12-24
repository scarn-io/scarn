import { Elysia } from "elysia";
import type { AppContext } from "@scarn/core/lib/di";
import { Result } from "@scarn/core/lib/result";
import { markTaskRunRuntimeReady } from "@scarn/core/tasks/task-run/application/mark-task-run-runtime-ready";
import {
  taskRunClaimCommandInputSchema,
  taskRunSchema,
} from "@scarn/core/tasks/task-run/contracts/task-run-contracts";
import { apiErrorResponseSchema } from "../../contracts";
import { createAuthenticated } from "./authenticated";
import { stdErrors, taskRunIdParamsSchema } from "./task-run-route-helpers";
import { responseSchemas } from "../response-schemas";

/** Where the worker reports that its runtime is ready to start the run. */
export const createTaskRunRuntimeReadyRoutes = (appContext: AppContext) =>
  new Elysia()
    .use(createAuthenticated(appContext.createUserAuthorizationService))
    .put(
      "/task-runs/:taskRunId/runtime-ready",
      {
        params: taskRunIdParamsSchema,
        body: taskRunClaimCommandInputSchema,
        response: responseSchemas({
          200: taskRunSchema,
          404: apiErrorResponseSchema,
          409: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "markTaskRunRuntimeReady",
          tags: ["TaskRuns"],
          description:
            "Records when the worker's runtime became ready to start the task run, under its current claim. Only the first call per claim is stored; later calls return the run unchanged. Requires the claim token and `executions:write`; returns 409 when the claim isn't held.",
        },
      },
      async ({ params, body, auth }) =>
        Result.unwrap(
          await markTaskRunRuntimeReady(
            taskRunIdParamsSchema.parse(params).taskRunId,
            taskRunClaimCommandInputSchema.parse(body),
            {
              userAuthz: auth.userAuthz,
              taskRunRepo: appContext.taskRunRepo,
              timeProvider: appContext.timeProvider,
            },
          ),
        ),
    );
