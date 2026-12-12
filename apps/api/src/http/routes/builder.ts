import { Elysia } from "elysia";
import { z } from "zod";
import type { AppContext } from "@scarn/core/lib/di";
import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";
import { listStarters } from "@scarn/core/pipeline-definitions/starters/application/list-starters";
import { starterSchema } from "@scarn/core/pipeline-definitions/starters/contracts/starter-contracts";
import { saveBuilderDrafts } from "@scarn/core/pipeline-definitions/builder/application/save-builder-drafts";
import { saveBuilderSession } from "@scarn/core/pipeline-definitions/builder/application/save-builder-session";
import {
  getBuilderDraft,
  getBuilderSessionDrafts,
  listBuilderDrafts,
} from "@scarn/core/pipeline-definitions/builder/application/get-builder-session-drafts";
import {
  builderDraftListSchema,
  builderDraftParamsSchema,
  builderDraftSchema,
  builderSessionDraftsSchema,
  builderSessionParamsSchema,
  saveBuilderDraftsBodySchema,
  saveBuilderDraftsResultSchema,
  saveBuilderSessionResultSchema,
} from "@scarn/core/pipeline-definitions/builder/contracts/builder-bundle-contracts";
import { Result } from "@scarn/core/lib/result";
import { createDesignerConversation } from "@scarn/core/conversations/conversation/application/create-designer-conversation";
import {
  conversationSchema,
  createDesignerConversationBodySchema,
} from "@scarn/core/conversations/conversation/contracts/conversation-contracts";
import { loadConversationFor } from "@scarn/core/pipeline-executions/pipeline-run/application/get-conversation";
import { apiErrorResponseSchema } from "../../contracts";
import { createAuthenticated } from "./authenticated";
import { responseSchemas } from "../response-schemas";

const projectParamsSchema = z.object({ projectId: uuidV7Schema });

const tags = ["Builder"];

/** The pipeline builder: the starters a member can begin from, opening a designer chat, and its session's drafts and Save. */
export const createBuilderRoutes = (appContext: AppContext) =>
  new Elysia()
    .use(createAuthenticated(appContext.createUserAuthorizationService))
    .get(
      "/projects/:projectId/builder/starters",
      {
        params: projectParamsSchema,
        response: responseSchemas({
          200: z.array(starterSchema),
          400: apiErrorResponseSchema,
          401: apiErrorResponseSchema,
          403: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
          500: apiErrorResponseSchema,
        }),
        detail: { operationId: "listBuilderStarters", tags },
      },
      async ({ params, auth }) =>
        await listStarters(projectParamsSchema.parse(params).projectId, {
          userAuthz: auth.userAuthz,
        }),
    )
    .post(
      "/projects/:projectId/builder/sessions/:sessionId/drafts",
      {
        params: builderSessionParamsSchema,
        body: saveBuilderDraftsBodySchema,
        response: responseSchemas({
          200: saveBuilderDraftsResultSchema,
          400: apiErrorResponseSchema,
          401: apiErrorResponseSchema,
          403: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
          409: apiErrorResponseSchema,
          422: apiErrorResponseSchema,
          500: apiErrorResponseSchema,
        }),
        detail: {
          operationId: "saveBuilderDrafts",
          tags,
          description:
            "Saves a builder bundle as draft versions of the builder session (a designer chat) in one transaction: the steps, then the pipeline document pinning them, then the automation document, validated as Save will. Nothing runs until the session is saved. Each item's `base` is what it builds on: `null` creates its key, a number edits that active version. Saving the same content again stores nothing (`saved: false`). Validator warnings such as `PIPELINE_UNGATED_SIDE_EFFECT` are returned in `warnings` and never block. Requires `pipelines:write`; 404 when the session isn't a designer chat of the project. Responds 409 `BUILDER_BUNDLE_STEP_EXISTS`, `BUILDER_BUNDLE_PIPELINE_EXISTS` or `BUILDER_BUNDLE_AUTOMATION_EXISTS` (`meta.kind`, `meta.key`) when an item with `base: null` names a key the project already has, 409 `BUILDER_BUNDLE_BASE_STALE` when an item's `base` is no longer its key's active version, and 422 `BUILDER_BUNDLE_AUTOMATION_NOT_PROJECT_SCOPE` for a work-item automation, with nothing saved.",
        },
      },
      async ({ params, body, auth }) =>
        await saveBuilderDrafts(
          {
            ...saveBuilderDraftsBodySchema.parse(body),
            ...builderSessionParamsSchema.parse(params),
            savedByTaskRunId: null,
          },
          { ...appContext, userAuthz: auth.userAuthz },
        ),
    )
    .post(
      "/projects/:projectId/builder/sessions/:sessionId/save",
      {
        params: builderSessionParamsSchema,
        response: responseSchemas({
          200: saveBuilderSessionResultSchema,
          400: apiErrorResponseSchema,
          401: apiErrorResponseSchema,
          403: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
          409: apiErrorResponseSchema,
          422: apiErrorResponseSchema,
          500: apiErrorResponseSchema,
        }),
        detail: {
          operationId: "saveBuilderSession",
          tags,
          description:
            "Save: makes the builder session's latest drafts active in one transaction and turns the automation on, recording the caller as who enabled it. Every draft's `base` must still be its key's active version, else 409 `BUILDER_BUNDLE_BASE_STALE` (\"Someone changed <key> since you started.\") and nothing changes. Saving again with no newer drafts changes nothing. Requires `pipelines:write`; 404 when the session isn't a designer chat of the project. Turn the automation off with `POST /projects/:projectId/automations/:key/disable`.",
        },
      },
      async ({ params, auth }) =>
        await saveBuilderSession(
          builderSessionParamsSchema.parse(params),
          { ...appContext, userAuthz: auth.userAuthz },
        ),
    )
    .get(
      "/projects/:projectId/builder/sessions/:sessionId/drafts/latest",
      {
        params: builderSessionParamsSchema,
        response: responseSchemas({
          200: builderSessionDraftsSchema,
          400: apiErrorResponseSchema,
          401: apiErrorResponseSchema,
          403: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
          500: apiErrorResponseSchema,
        }),
        detail: {
          operationId: "getBuilderSessionDrafts",
          tags,
          description:
            "The builder session's latest draft (`draft`, null before its first): its `number`, who saved it (`savedByTaskRunId`, with the run's `machineName` and AI `provider` when known), whether Save made it the session's saved state (`saved`), the `bundle` with every step's content, the pipeline and automation documents and each item's `base`, and the `versions` it holds. Post `bundle` back to `POST …/drafts` to restore it. Requires `pipelines:write`; 404 when the session isn't a designer chat of the project.",
        },
      },
      async ({ params, auth }) =>
        await getBuilderSessionDrafts(
          builderSessionParamsSchema.parse(params),
          { ...appContext, userAuthz: auth.userAuthz },
        ),
    )
    .get(
      "/projects/:projectId/builder/sessions/:sessionId/drafts",
      {
        params: builderSessionParamsSchema,
        response: responseSchemas({
          200: builderDraftListSchema,
          400: apiErrorResponseSchema,
          401: apiErrorResponseSchema,
          403: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
          500: apiErrorResponseSchema,
        }),
        detail: {
          operationId: "listBuilderDrafts",
          tags,
          description:
            "The builder session's drafts, oldest first: each save of a bundle that changed what the session holds, numbered from 1 (a starter's bundle is draft 1), with the task run that saved it. Requires `pipelines:write`; 404 when the session isn't a designer chat of the project.",
        },
      },
      async ({ params, auth }) =>
        await listBuilderDrafts(builderSessionParamsSchema.parse(params), {
          ...appContext,
          userAuthz: auth.userAuthz,
        }),
    )
    .get(
      "/projects/:projectId/builder/sessions/:sessionId/drafts/:number",
      {
        params: builderDraftParamsSchema,
        response: responseSchemas({
          200: builderDraftSchema,
          400: apiErrorResponseSchema,
          401: apiErrorResponseSchema,
          403: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
          500: apiErrorResponseSchema,
        }),
        detail: {
          operationId: "getBuilderDraft",
          tags,
          description:
            "One draft of the builder session by number, as `GET …/drafts/latest` returns the latest. Restore posts its `bundle` to `POST …/drafts`, which saves it as a new draft. Requires `pipelines:write`; 404 when the session isn't a designer chat of the project or has no such draft.",
        },
      },
      async ({ params, auth }) =>
        await getBuilderDraft(builderDraftParamsSchema.parse(params), {
          ...appContext,
          userAuthz: auth.userAuthz,
        }),
    )
    .post(
      "/projects/:projectId/builder/conversations",
      {
        params: projectParamsSchema,
        body: createDesignerConversationBodySchema,
        response: responseSchemas({
          201: conversationSchema,
          400: apiErrorResponseSchema,
          401: apiErrorResponseSchema,
          403: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
          409: apiErrorResponseSchema,
          422: apiErrorResponseSchema,
          500: apiErrorResponseSchema,
        }),
        detail: {
          operationId: "createDesignerConversation",
          tags,
          description:
            "Opens a designer chat. With the person's description of what should happen (`body`), queues the designer's first turn. With a starter's key (`starterKey`), queues no turn: the starter's bundle is the session's first draft (every item with `base: null`), which Save can activate before any message; 404 for an unknown starter. The chat runs with the project's chat defaults, except that its instructions are Scarn's built-in designer instructions, its git is read-only and it holds no work item grants. Returns 201 with the conversation. Requires `pipelines:write` and `executions:write`. Refused with 409 `Scarn.ConcurrencyGroupFull` as `createProjectConversation` is, with nothing stored.",
        },
      },
      async ({ params, body, auth, set }) => {
        const created = Result.unwrap(
          await createDesignerConversation(
            {
              projectId: projectParamsSchema.parse(params).projectId,
              ...createDesignerConversationBodySchema.parse(body),
            },
            { kind: "web", userAuthz: auth.userAuthz },
            appContext,
          ),
        );
        set.status = 201;
        return Result.unwrap(
          await loadConversationFor(
            created.conversationId,
            auth.userAuthz.actorId,
            appContext,
          ),
        );
      },
    );
