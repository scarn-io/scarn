import { Elysia } from "elysia";
import type { AppContext } from "@scarn/core/lib/di";
import { Result } from "@scarn/core/lib/result";
import { resolveTaskRunEnvironmentSecrets } from "@scarn/core/tasks/task-run/application/resolve-task-run-environment-secrets";
import {
  resolveTaskRunEnvironmentInputSchema,
  taskRunEnvironmentSchema,
} from "@scarn/core/tasks/task-run/contracts/task-run-environment-contracts";
import { apiErrorResponseSchema } from "../../contracts";
import { createAuthenticated } from "./authenticated";
import { stdErrors, taskRunIdParamsSchema } from "./task-run-route-helpers";
import { responseSchemas } from "../response-schemas";

/** Where the worker fetches the project secrets its environment needs. */
export const createTaskRunEnvironmentRoutes = (appContext: AppContext) =>
  new Elysia()
    .use(createAuthenticated(appContext.createUserAuthorizationService))
    .post(
      "/task-runs/:taskRunId/environment",
      {
        params: taskRunIdParamsSchema,
        body: resolveTaskRunEnvironmentInputSchema,
        response: responseSchemas({
          200: taskRunEnvironmentSchema,
          400: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
          409: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "resolveTaskRunEnvironment",
          tags: ["TaskRuns"],
          description:
            "Returns the values of the named project secrets for the task run's project, lists the names the project has no secret for in `missing`, and lists the secrets it holds back in `withheld` with a reason: `not_sendable` when the secret is not marked `sendToWorkers`, `permission` when the claiming user lacks `secret-values:read`. A secret is delivered only when it is marked `sendToWorkers` and the claiming user holds `secret-values:read`. Each delivered secret is marked used and its delivery recorded (kept 90 days, shown as `lastSent` on the project secret list); withheld secrets are neither marked used nor fail the request. Requires the claim token and `executions:write`. Only secrets referenced by the run's environment (its inline vars, or its pinned named environment version) or by the step's MCP servers' worker vars may be asked for; any other name returns 403 `SECRET_NOT_REFERENCED`.",
        },
      },
      async ({ params, body, auth }) =>
        Result.unwrap(
          await resolveTaskRunEnvironmentSecrets(
            taskRunIdParamsSchema.parse(params).taskRunId,
            resolveTaskRunEnvironmentInputSchema.parse(body),
            {
              userAuthz: auth.userAuthz,
              taskRunRepo: appContext.taskRunRepo,
              taskExecutionConfigRepo: appContext.taskExecutionConfigRepo,
              environmentRepo: appContext.environmentRepo,
              secretRepo: appContext.secretRepo,
              secretDeliveryRepo: appContext.secretDeliveryRepo,
              secretCipher: appContext.secretCipher,
              timeProvider: appContext.timeProvider,
            },
          ),
        ),
    );
