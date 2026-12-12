import { Elysia } from "elysia";
import { z } from "zod";
import type { AppContext } from "@scarn/core/lib/di";
import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";
import { listLibraryEntries } from "@scarn/core/pipeline-definitions/library/application/list-library-entries";
import { libraryEntryListSchema } from "@scarn/core/pipeline-definitions/library/contracts/library-contracts";
import { saveBuilderDrafts } from "@scarn/core/pipeline-definitions/builder/application/save-builder-drafts";
import { saveLibraryPick } from "@scarn/core/pipeline-definitions/builder/application/save-library-pick";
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
  saveBuilderDraftsRequestSchema,
  saveBuilderDraftsResultSchema,
} from "@scarn/core/pipeline-definitions/builder/contracts/builder-bundle-contracts";
import {
  saveBuilderSessionBodySchema,
  saveBuilderSessionSetupResultSchema,
} from "@scarn/core/pipeline-definitions/builder/contracts/save-builder-session-contracts";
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

/** The pipeline builder: the library entries a member can begin from, opening a designer chat, and its session's drafts and Save. */
export const createBuilderRoutes = (appContext: AppContext) =>
  new Elysia()
    .use(createAuthenticated(appContext.createUserAuthorizationService))
    .get(
      "/projects/:projectId/library",
      {
        params: projectParamsSchema,
        response: responseSchemas({
          200: libraryEntryListSchema,
          400: apiErrorResponseSchema,
          401: apiErrorResponseSchema,
          403: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
          500: apiErrorResponseSchema,
        }),
        detail: {
          operationId: "listLibraryEntries",
          tags,
          description:
            "Every library entry Scarn ships, starters first: its copy, its options' JSON schema and example, and its default build (default options under its default base key) as a builder bundle with every item `base: null`. Entries the builder can't hold yet are listed with `openable: false`, a null `bundle` and `unavailableReason`. Requires `executions:read`.",
        },
      },
      async ({ params, auth }) =>
        await listLibraryEntries(projectParamsSchema.parse(params).projectId, {
          userAuthz: auth.userAuthz,
        }),
    )
    .post(
      "/projects/:projectId/builder/sessions/:sessionId/drafts",
      {
        params: builderSessionParamsSchema,
        body: saveBuilderDraftsRequestSchema,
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
            "Saves a builder bundle as draft versions of the builder session (a designer chat) in one transaction: the steps, then the pipeline document pinning them, then the automation document, validated as Save will. Nothing runs until the session is saved. Instead of a bundle, the body can be a library pick, `{ entry, options, baseKey? }`: the server runs the entry's `build` with those options under `baseKey` (the entry's `defaultBaseKey` when omitted), saves the result as the next draft with every item `base: null` and origin `library:<ref>@<version>`, and records the pick; 404 for an unknown entry, 422 `LIBRARY_OPTIONS_INVALID` (`meta.issues`), `SETUP_BASE_KEY_INVALID` or `LIBRARY_ENTRY_NOT_OPENABLE`. Each item's `base` is what it builds on: `null` creates its key, a number edits that active version. Saving the same content again stores nothing (`saved: false`). Validator warnings such as `PIPELINE_UNGATED_SIDE_EFFECT` are returned in `warnings` and never block. Requires `pipelines:write`; 404 when the session isn't a designer chat of the project. Responds 409 `BUILDER_BUNDLE_STEP_EXISTS`, `BUILDER_BUNDLE_PIPELINE_EXISTS` or `BUILDER_BUNDLE_AUTOMATION_EXISTS` (`meta.kind`, `meta.key`) when an item with `base: null` names a key the project already has, 409 `BUILDER_BUNDLE_BASE_STALE` when an item's `base` is no longer its key's active version, and 422 `BUILDER_BUNDLE_AUTOMATION_NOT_PROJECT_SCOPE` for a work-item automation, with nothing saved.",
        },
      },
      async ({ params, body, auth }) => {
        const request = saveBuilderDraftsRequestSchema.parse(body);
        const session = builderSessionParamsSchema.parse(params);
        const deps = { ...appContext, userAuthz: auth.userAuthz };
        return "entry" in request
          ? await saveLibraryPick({ ...request, ...session }, deps)
          : await saveBuilderDrafts(
              { ...request, ...session, savedByTaskRunId: null },
              deps,
            );
      },
    )
    .post(
      "/projects/:projectId/builder/sessions/:sessionId/save",
      {
        params: builderSessionParamsSchema,
        body: saveBuilderSessionBodySchema.optional(),
        response: responseSchemas({
          200: saveBuilderSessionSetupResultSchema,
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
            "Save: saves the builder session through a setup, in one transaction. When the latest draft is exactly the build of one of the session's library picks (matched by build hash), the newest such pick makes it a library setup with that entry, version, options and base key; otherwise it is a custom setup, forked from the latest pick's entry if any, with base key `baseKey` (default: the pipeline's key). The session is the setup's `conversationId`: the first Save creates it, a later one updates it, turning it library or custom as the drafts now are. The latest drafts become active and owned by the setup, and the first Save turns the automation on, recording the caller as who enabled it. Nothing is written on any error: 409 `BUILDER_BUNDLE_BASE_STALE` (\"Someone changed <key> since you started.\") when a draft's `base` is no longer its key's active version; 409 `SETUP_KEY_TAKEN` when a key is live and owned by git or another setup, or the base key is another setup's (`meta.clashes`, each with its `owner`; `meta.suggestedBaseKey`); 422 `BUILDER_SESSION_EMPTY` before the first draft; 422 `SETUP_BASE_KEY_REQUIRED` for a setup without a pipeline and no `baseKey`. Saving again with no newer drafts changes nothing. Requires `pipelines:write`; 404 when the session isn't a designer chat of the project. Turn the automation off with `POST /projects/:projectId/automations/:key/disable`.",
        },
      },
      async ({ params, body, auth }) =>
        await saveBuilderSession(
          {
            ...builderSessionParamsSchema.parse(params),
            ...saveBuilderSessionBodySchema.parse(body ?? {}),
          },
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
            "Opens a designer chat. With the person's description of what should happen (`body`), queues the designer's first turn. With a library entry's ref (`entryRef`, e.g. `scarn/bug-repro`), queues no turn: the entry's default build, as `GET /projects/:projectId/library` lists it, is the session's first draft (every item with `base: null`), which Save can activate before any message; 404 for an unknown entry, 422 for one the builder can't open. The chat runs with the project's chat defaults, except that its instructions are Scarn's built-in designer instructions, its git is read-only and it holds no work item grants. Returns 201 with the conversation. Requires `pipelines:write` and `executions:write`. Refused with 409 `Scarn.ConcurrencyGroupFull` as `createProjectConversation` is, with nothing stored.",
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
