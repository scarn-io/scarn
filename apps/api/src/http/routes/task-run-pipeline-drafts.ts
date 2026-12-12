import { Elysia } from "elysia";
import type { AppContext } from "@scarn/core/lib/di";
import { Result } from "@scarn/core/lib/result";
import { saveTaskRunPipelineDrafts } from "@scarn/core/pipeline-definitions/builder/application/save-task-run-pipeline-drafts";
import {
  saveBuilderDraftsResultSchema,
  saveTaskRunPipelineDraftsInputSchema,
} from "@scarn/core/pipeline-definitions/builder/contracts/builder-bundle-contracts";
import { apiErrorResponseSchema } from "../../contracts";
import { stdErrors, taskRunIdParamsSchema } from "./task-run-route-helpers";
import { responseSchemas } from "../response-schemas";

/**
 * The builder drafts a running Task's agent saves through
 * `scarn-save-pipeline-draft`. The claim token is the credential.
 */
export const createTaskRunPipelineDraftRoutes = (appContext: AppContext) =>
  new Elysia().post(
    "/task-runs/:taskRunId/pipeline-drafts",
    {
      params: taskRunIdParamsSchema,
      body: saveTaskRunPipelineDraftsInputSchema,
      response: responseSchemas({
        200: saveBuilderDraftsResultSchema,
        404: apiErrorResponseSchema,
        409: apiErrorResponseSchema,
        ...stdErrors,
      }),
      detail: {
        operationId: "saveTaskRunPipelineDrafts",
        tags: ["TaskRuns"],
        description:
          "Saves a builder bundle for the running task run's agent as draft versions of its chat's builder session (the Task's conversation), recorded as saved by the run, as `POST /projects/:projectId/builder/sessions/:sessionId/drafts` does. Nothing runs until a person saves the session. Needs the Task's `pipelineDraft:create` grant on `project` (else 403 `PIPELINE_DRAFT_GRANT_MISSING`) and the claiming user's `pipelines:write` (else 403 `PROJECT_FORBIDDEN`); any chat whose config grants it may save, not only a designer chat. 422 `PIPELINE_DRAFT_NO_CONVERSATION` when the run isn't in a chat. Returns what was saved (`saved: false` when the content was already the latest draft) and the validators' `warnings`. 409 `BUILDER_BUNDLE_*_EXISTS`, 409 `BUILDER_BUNDLE_BASE_STALE`, and 422 validation errors carry their details, with nothing saved. Authorized by the claim token alone; no session.",
      },
    },
    async ({ params, body }) =>
      Result.unwrap(
        await saveTaskRunPipelineDrafts(
          taskRunIdParamsSchema.parse(params).taskRunId,
          saveTaskRunPipelineDraftsInputSchema.parse(body),
          appContext,
        ),
      ),
  );
