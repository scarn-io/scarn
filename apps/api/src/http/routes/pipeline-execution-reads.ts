import { Elysia } from "elysia";
import { z } from "zod";
import type { AppContext } from "@scarn/core/lib/di";
import { Result } from "@scarn/core/lib/result";
import { revalidatePipelineRun as revalidatePipelineExecution } from "@scarn/core/pipeline-executions/pipeline-run/application/get-pipeline-run";
import { getVisitThread } from "@scarn/core/pipeline-executions/pipeline-run/application/get-visit-thread";
import { listWorkItemDecisionWaits } from "@scarn/core/pipeline-executions/pipeline-run/application/list-work-item-decision-waits";
import { listWorkItemQuestions } from "@scarn/core/pipeline-executions/pipeline-run/application/list-work-item-questions";
import {
  countPipelineRunsByProjectId as countPipelineExecutionsByProjectId,
  listPipelineRunsByProjectId as listPipelineExecutionsByProjectId,
} from "@scarn/core/pipeline-executions/pipeline-run/application/list-pipeline-runs";
import {
  getPipelineExecutionInputSchema,
  listWorkItemQuestionsInputSchema,
  pipelineExecutionCountSchema,
  pipelineExecutionSchema,
  paginatedPipelineExecutionSummariesSchema,
  visitThreadSchema,
  workItemDecisionWaitSchema,
  workItemQuestionSchema,
} from "@scarn/core/pipeline-executions/pipeline-run/contracts/pipeline-run-contracts";
import { apiErrorResponseSchema } from "../../contracts";
import { createOptionallyAuthenticated } from "./authenticated";
import {
  countPipelineExecutionsRouteQuerySchema,
  listPipelineExecutionsRouteQuerySchema,
  toListPipelineExecutionsQuery,
} from "./pipeline-executions-query";
import { etagMatches, respondWithKnownEtag, strongEtag } from "../etag";
import { responseSchemas } from "../response-schemas";

/**
 * The read side of `/pipeline-executions`, plus the pipeline side of a work
 * item's comments (`/work-items/:workItemId/questions`) and decision waits
 * (`/work-items/:workItemId/decision-waits`).
 *
 * Uses `createOptionallyAuthenticated` rather than `createAuthenticated`: this
 * seam is also what lets non-members of a public project — including fully
 * anonymous callers — read execution details without a session (issue #149).
 * Each use case's `requireProjectPermission` call still enforces the real
 * check; a missing/non-member session on a private project is denied exactly
 * as before (401/403).
 */
const pipelineExecutionIdParamsSchema = z.object({
  pipelineExecutionId: getPipelineExecutionInputSchema,
});

const workItemIdParamsSchema = z.object({
  workItemId: listWorkItemQuestionsInputSchema,
});

const visitThreadParamsSchema = pipelineExecutionIdParamsSchema.extend({
  visitId: getPipelineExecutionInputSchema,
});

export const createPipelineExecutionReadRoutes = (appContext: AppContext) =>
  new Elysia()
    .use(
      createOptionallyAuthenticated(appContext.createUserAuthorizationService),
    )
    .get(
      "/pipeline-executions/count",
      {
        query: countPipelineExecutionsRouteQuerySchema,
        response: responseSchemas({
          200: pipelineExecutionCountSchema,
          401: apiErrorResponseSchema,
          403: apiErrorResponseSchema,
          422: apiErrorResponseSchema,
          500: apiErrorResponseSchema,
        }),
        detail: {
          operationId: "countPipelineExecutions",
          description:
            "How many of a project's runs match the filters of `GET /pipeline-executions`, as its `pagination.total` counts them, without reading any. Requires `executions:read`.",
          tags: ["PipelineExecutions"],
        },
      },
      async ({ query, auth }) =>
        await countPipelineExecutionsByProjectId(
          countPipelineExecutionsRouteQuerySchema.parse(query),
          { ...appContext, userAuthz: auth.userAuthz },
        ),
    )
    .get(
      "/pipeline-executions/:pipelineExecutionId",
      {
        params: pipelineExecutionIdParamsSchema,
        response: responseSchemas({
          200: pipelineExecutionSchema,
          304: z.null().optional(),
          401: apiErrorResponseSchema,
          403: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
          422: apiErrorResponseSchema,
          500: apiErrorResponseSchema,
        }),
        detail: {
          operationId: "getPipelineExecution",
          description:
            "A run with its visits, lane groups and lanes, its `input`, and its `output`: the args of the succeed node it ended at, null unless it succeeded at one. The response carries an `ETag` header; send it back as `If-None-Match` to get 304 with no body while nothing the response shows has changed (a lapsed Task lease counts as a change). Requires `executions:read`, checked before any 304.",
          tags: ["PipelineExecutions"],
        },
      },
      async ({ params, auth, request, set }) => {
        const read = Result.unwrap(
          await revalidatePipelineExecution(
            pipelineExecutionIdParamsSchema.parse(params).pipelineExecutionId,
            (versionTag) => etagMatches(strongEtag(versionTag), request),
            { ...appContext, userAuthz: auth.userAuthz },
          ),
        );
        return respondWithKnownEtag(
          { etag: strongEtag(read.versionTag), body: read.execution },
          set,
        );
      },
    )
    .get(
      "/pipeline-executions/:pipelineExecutionId/visits/:visitId/thread",
      {
        params: visitThreadParamsSchema,
        response: responseSchemas({
          200: visitThreadSchema,
          401: apiErrorResponseSchema,
          403: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
          422: apiErrorResponseSchema,
          500: apiErrorResponseSchema,
        }),
        detail: {
          operationId: "getVisitThread",
          description:
            "A visit's conversation: its latest Task and every earlier run it continues, oldest first, with the messages sent to each. Requires `executions:read`.",
          tags: ["PipelineExecutions"],
        },
      },
      async ({ params, auth }) =>
        Result.unwrap(
          await getVisitThread(visitThreadParamsSchema.parse(params), {
            ...appContext,
            userAuthz: auth.userAuthz,
          }),
        ),
    )
    // The list serves a page of the summary contract; the detail route above
    // keeps the full tree. See `pipelineExecutionSummarySchema`.
    .get(
      "/pipeline-executions",
      {
        query: listPipelineExecutionsRouteQuerySchema,
        response: responseSchemas({
          200: paginatedPipelineExecutionSummariesSchema,
          401: apiErrorResponseSchema,
          403: apiErrorResponseSchema,
          422: apiErrorResponseSchema,
          500: apiErrorResponseSchema,
        }),
        detail: {
          operationId: "listPipelineExecutions",
          tags: ["PipelineExecutions"],
        },
      },
      async ({ query, auth }) =>
        await listPipelineExecutionsByProjectId(
          toListPipelineExecutionsQuery(
            listPipelineExecutionsRouteQuerySchema.parse(query),
          ),
          { ...appContext, userAuthz: auth.userAuthz },
        ),
    )
    .get(
      "/work-items/:workItemId/questions",
      {
        params: workItemIdParamsSchema,
        response: responseSchemas({
          200: z.array(workItemQuestionSchema),
          401: apiErrorResponseSchema,
          403: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
          422: apiErrorResponseSchema,
          500: apiErrorResponseSchema,
        }),
        detail: {
          operationId: "listWorkItemQuestions",
          description:
            "The question comments runs posted on a work item, oldest first, each with the run and visit that asked it and its status (`open`, `answered` or `not_needed`). The comments UI reads it so the comments API needn't know about runs. Requires `comments:read`.",
          tags: ["WorkItems"],
        },
      },
      async ({ params, auth }) =>
        Result.unwrap(
          await listWorkItemQuestions(
            workItemIdParamsSchema.parse(params).workItemId,
            { ...appContext, userAuthz: auth.userAuthz },
          ),
        ),
    )
    .get(
      "/work-items/:workItemId/decision-waits",
      {
        params: workItemIdParamsSchema,
        response: responseSchemas({
          200: z.array(workItemDecisionWaitSchema),
          401: apiErrorResponseSchema,
          403: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
          422: apiErrorResponseSchema,
          500: apiErrorResponseSchema,
        }),
        detail: {
          operationId: "listWorkItemDecisionWaits",
          description:
            "The waiting decision visits on a work item's unfinished runs, oldest first, each with its run, node and the actions it offers. Requires `executions:read`.",
          tags: ["WorkItems"],
        },
      },
      async ({ params, auth }) =>
        Result.unwrap(
          await listWorkItemDecisionWaits(
            workItemIdParamsSchema.parse(params).workItemId,
            { ...appContext, userAuthz: auth.userAuthz },
          ),
        ),
    );
