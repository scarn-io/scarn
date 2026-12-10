import { Elysia } from "elysia";
import { z } from "zod";
import type { AppContext } from "@scarn/core/lib/di";
import { Result } from "@scarn/core/lib/result";
import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";
import { listConcurrencyGroups } from "@scarn/core/pipeline-definitions/concurrency-group/application/list-concurrency-groups";
import { upsertConcurrencyGroup } from "@scarn/core/pipeline-definitions/concurrency-group/application/upsert-concurrency-group";
import { deleteConcurrencyGroup } from "@scarn/core/pipeline-definitions/concurrency-group/application/delete-concurrency-group";
import {
  concurrencyGroupDefinitionSchema,
  concurrencyGroupKeySchema,
  concurrencyGroupSchema,
  deleteConcurrencyGroupResultSchema,
  listConcurrencyGroupsKindSchema,
} from "@scarn/core/pipeline-definitions/concurrency-group/contracts/concurrency-group-contracts";
import { apiErrorResponseSchema } from "../../contracts";
import { createAuthenticated } from "./authenticated";
import { stdErrors } from "./task-run-route-helpers";
import { responseSchemas } from "../response-schemas";

const projectParamsSchema = z.object({
  projectId: uuidV7Schema,
});

const concurrencyGroupParamsSchema = projectParamsSchema.extend({
  key: concurrencyGroupKeySchema,
});

const listConcurrencyGroupsQuerySchema = z.object({
  kind: listConcurrencyGroupsKindSchema,
});

/**
 * A project's concurrency groups. Named groups are written here; step and
 * schedule groups follow their declarers and are only listed. Reads need
 * `executions:read`, writes `executions:write`.
 */
export const createConcurrencyGroupRoutes = (appContext: AppContext) =>
  new Elysia()
    .use(createAuthenticated(appContext.createUserAuthorizationService))
    .get(
      "/projects/:projectId/concurrency-groups",
      {
        params: projectParamsSchema,
        query: listConcurrencyGroupsQuerySchema,
        response: responseSchemas({
          200: z.array(concurrencyGroupSchema),
          404: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "listConcurrencyGroups",
          tags: ["Concurrency groups"],
        },
      },
      async ({ params, query, auth }) =>
        await listConcurrencyGroups(
          {
            ...projectParamsSchema.parse(params),
            ...listConcurrencyGroupsQuerySchema.parse(query),
          },
          {
            userAuthz: auth.userAuthz,
            concurrencyGroupRepo: appContext.concurrencyGroupRepo,
          },
        ),
    )
    .put(
      "/projects/:projectId/concurrency-groups/:key",
      {
        params: concurrencyGroupParamsSchema,
        body: concurrencyGroupDefinitionSchema,
        response: responseSchemas({
          200: concurrencyGroupSchema,
          404: apiErrorResponseSchema,
          409: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "upsertConcurrencyGroup",
          tags: ["Concurrency groups"],
        },
      },
      async ({ params, body, auth }) =>
        Result.unwrap(
          await upsertConcurrencyGroup(
            { ...concurrencyGroupParamsSchema.parse(params), ...body },
            {
              userAuthz: auth.userAuthz,
              concurrencyGroupRepo: appContext.concurrencyGroupRepo,
              timeProvider: appContext.timeProvider,
            },
          ),
        ),
    )
    .delete(
      "/projects/:projectId/concurrency-groups/:key",
      {
        params: concurrencyGroupParamsSchema,
        response: responseSchemas({
          200: deleteConcurrencyGroupResultSchema,
          404: apiErrorResponseSchema,
          409: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "deleteConcurrencyGroup",
          tags: ["Concurrency groups"],
        },
      },
      async ({ params, auth }) =>
        Result.unwrap(
          await deleteConcurrencyGroup(
            concurrencyGroupParamsSchema.parse(params),
            {
              userAuthz: auth.userAuthz,
              concurrencyGroupRepo: appContext.concurrencyGroupRepo,
              timeProvider: appContext.timeProvider,
            },
          ),
        ),
    );
