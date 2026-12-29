import { Elysia } from "elysia";
import { z } from "zod";
import type { AppContext } from "@scarn/core/lib/di";
import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";
import { validateDefinitions } from "@scarn/core/pipeline-definitions/definition-batch/application/validate-definitions";
import {
  validateDefinitionsBodySchema,
  validateDefinitionsResultSchema,
} from "@scarn/core/pipeline-definitions/definition-batch/contracts/definition-batch-contracts";
import { apiErrorResponseSchema } from "../../contracts";
import { createAuthenticated } from "./authenticated";
import { stdErrors } from "./task-run-route-helpers";
import { responseSchemas } from "../response-schemas";

const projectParamsSchema = z.object({
  projectId: uuidV7Schema,
});

/**
 * Checks a push's definitions in one request before it writes any. Invalid
 * definitions are a 200 with their issues; only a malformed envelope is a
 * 422. Needs `pipelines:write`, like the rest of push.
 */
export const createDefinitionBatchRoutes = (appContext: AppContext) =>
  new Elysia()
    .use(createAuthenticated(appContext.createUserAuthorizationService))
    .post(
      "/projects/:projectId/definitions/validate",
      {
        params: projectParamsSchema,
        body: validateDefinitionsBodySchema,
        response: responseSchemas({
          200: validateDefinitionsResultSchema,
          404: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "validateDefinitions",
          tags: ["Definitions"],
        },
      },
      async ({ params, body, auth }) =>
        await validateDefinitions(
          { ...projectParamsSchema.parse(params), ...body },
          {
            userAuthz: auth.userAuthz,
            automationRepo: appContext.automationRepo,
            concurrencyGroupRepo: appContext.concurrencyGroupRepo,
            stepDefinitionRepo: appContext.stepDefinitionRepo,
            pipelineGraphRepo: appContext.pipelineGraphRepo,
            environmentRepo: appContext.environmentRepo,
            taskExecutionConfigRepo: appContext.taskExecutionConfigRepo,
            projectIntegrationRepo: appContext.projectIntegrationRepo,
            githubInstallationRepo: appContext.githubInstallationRepo,
            timeProvider: appContext.timeProvider,
          },
        ),
    );
