import { Elysia } from "elysia";
import { z } from "zod";
import type { AppContext } from "@scarn/core/lib/di";
import { Result } from "@scarn/core/lib/result";
import { actOnTaskAndAdvance } from "@scarn/core/pipeline-executions/pipeline-run/application/task-and-advance";
import { sendMessage } from "@scarn/core/conversations/conversation/application/send-message";
import {
  getConversation,
  listWorkItemConversations,
  loadConversationFor,
} from "@scarn/core/pipeline-executions/pipeline-run/application/get-conversation";
import { startChat } from "@scarn/core/conversations/conversation/application/start-chat";
import { deleteRepoConversation } from "@scarn/core/conversations/conversation/application/delete-repo-conversation";
import { retryRepoConversation } from "@scarn/core/conversations/conversation/application/retry-repo-conversation";
import {
  listProjectConversations,
  withRepoConversationView,
} from "@scarn/core/conversations/conversation/application/repo-conversation-view";
import {
  conversationIdParamsSchema,
  conversationSchema,
  createRepoConversationBodySchema,
  listProjectConversationsQuerySchema,
  projectConversationsPageSchema,
  retryRepoConversationBodySchema,
  sendConversationMessageBodySchema,
  workItemConversationSchema,
} from "@scarn/core/conversations/conversation/contracts/conversation-contracts";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import { parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getProjectInputSchema } from "@scarn/core/projects/project/contracts/project-contracts";
import { listWorkItemQuestionsInputSchema } from "@scarn/core/pipeline-executions/pipeline-run/contracts/pipeline-run-contracts";
import { apiErrorResponseSchema } from "../../contracts";
import {
  createAuthenticated,
  createOptionallyAuthenticated,
} from "./authenticated";
import { responseSchemas } from "../response-schemas";

/**
 * A Task's conversation between its agent and people: reading it, sending
 * a message (the next turn), and retrying its latest Task.
 */
const workItemIdParamsSchema = z.object({
  workItemId: listWorkItemQuestionsInputSchema,
});

const projectIdParamsSchema = z.object({ projectId: getProjectInputSchema });

/** The conversation as `userAuthz`'s actor sees it, with a chat's fields. */
const conversationFor = async (
  appContext: AppContext,
  userAuthz: UserAuthorizationService,
  conversationId: string,
) =>
  Result.unwrap(
    await loadConversationFor(
      parseUuidV7(conversationId),
      userAuthz.actorId,
      appContext,
    ),
  );

const errorResponses = {
  401: apiErrorResponseSchema,
  403: apiErrorResponseSchema,
  404: apiErrorResponseSchema,
  409: apiErrorResponseSchema,
  422: apiErrorResponseSchema,
  500: apiErrorResponseSchema,
};

/** Reads; optionally authenticated so public projects' conversations are readable. */
const createConversationReadRoutes = (appContext: AppContext) =>
  new Elysia()
    .use(
      createOptionallyAuthenticated(appContext.createUserAuthorizationService),
    )
    .get(
      "/conversations/:conversationId",
      {
        params: conversationIdParamsSchema,
        response: responseSchemas({
          200: conversationSchema,
          ...errorResponses,
        }),
        detail: {
          operationId: "getConversation",
          description:
            "A conversation with its messages, oldest first, the step visit it belongs to, and how that step ends (`findings` or `conversation`). Requires `executions:read`.",
          tags: ["Conversations"],
        },
      },
      async ({ params, auth }) =>
        Result.unwrap(
          await getConversation(conversationIdParamsSchema.parse(params), {
            ...appContext,
            userAuthz: auth.userAuthz,
          }),
        ),
    )
    .get(
      "/work-items/:workItemId/conversations",
      {
        params: workItemIdParamsSchema,
        response: responseSchemas({
          200: z.array(workItemConversationSchema),
          ...errorResponses,
        }),
        detail: {
          operationId: "listWorkItemConversations",
          description:
            "A work item's conversations, newest first, each with its status, step node and last message time. Requires `executions:read`.",
          tags: ["Conversations"],
        },
      },
      async ({ params, auth }) =>
        Result.unwrap(
          await listWorkItemConversations(
            workItemIdParamsSchema.parse(params).workItemId,
            { ...appContext, userAuthz: auth.userAuthz },
          ),
        ),
    )
    .get(
      "/projects/:projectId/conversations",
      {
        params: projectIdParamsSchema,
        query: listProjectConversationsQuerySchema,
        response: responseSchemas({
          200: projectConversationsPageSchema,
          ...errorResponses,
        }),
        detail: {
          operationId: "listProjectConversations",
          description:
            "A project's chats (repo conversations, not work items' conversations), newest first, each with its first-message preview, creator, derived state, last activity and short pinned commit. Pass `nextCursor` as `before` for the next page. Requires `executions:read`.",
          tags: ["Conversations"],
        },
      },
      async ({ params, query, auth }) =>
        Result.unwrap(
          await listProjectConversations(
            projectIdParamsSchema.parse(params).projectId,
            listProjectConversationsQuerySchema.parse(query),
            { ...appContext, userAuthz: auth.userAuthz },
          ),
        ),
    );

const createConversationWriteRoutes = (appContext: AppContext) =>
  new Elysia()
    .use(createAuthenticated(appContext.createUserAuthorizationService))
    .post(
      "/projects/:projectId/conversations",
      {
        params: projectIdParamsSchema,
        body: createRepoConversationBodySchema,
        response: responseSchemas({
          201: conversationSchema,
          ...errorResponses,
        }),
        detail: {
          operationId: "createProjectConversation",
          description:
            "Opens a chat about the project's repo with the person's first question (`body`) and queues the agent's first turn. `overrides` may set `environment` (`{ name }` or null for the repo default) and `git` (`baseBranch`, `gitCredentials`) for this chat only; absent fields inherit the project's chat defaults. Any other field is refused with 422, as is an override naming an unknown environment. Returns 201 with the conversation. Requires `executions:write`, which also covers `gitCredentials: \"auto\"`. The chat joins the concurrency groups its chat config names: when one is full but has waiting room, the Task waits for a slot; when one is full with no room, refused with 409 `Scarn.ConcurrencyGroupFull` (`meta.holders` names the Tasks in it) and nothing is stored.",
          tags: ["Conversations"],
        },
      },
      async ({ params, body, auth, set }) => {
        const created = Result.unwrap(
          await startChat(
            {
              projectId: projectIdParamsSchema.parse(params).projectId,
              ...createRepoConversationBodySchema.parse(body),
            },
            { kind: "web", userAuthz: auth.userAuthz },
            appContext,
          ),
        );
        set.status = 201;
        return await conversationFor(
          appContext,
          auth.userAuthz,
          created.conversationId,
        );
      },
    )
    .post(
      "/conversations/:conversationId/messages",
      {
        params: conversationIdParamsSchema,
        body: sendConversationMessageBodySchema,
        response: responseSchemas({
          200: conversationSchema,
          ...errorResponses,
        }),
        detail: {
          operationId: "sendConversationMessage",
          description:
            "Sends a person's message in a conversation. Requires `comments:write`. The message joins the next turn when one already waits; is the latest Task's next turn when that Task takes turns and has one left (queued at once when it waits for a person, else when its attempt ends); and otherwise starts a follow-up Task with the latest Task's config, which waits for the running turn if there is one. Refused with 409 `Scarn.ConcurrencyGroupFull` only when a concurrency group the follow-up would join is full; `meta.holders` names the Tasks in it, and nothing is stored. A keyed conversation (one a pipeline step names by key) takes no follow-up: a message that would start one is refused with 409 `CONVERSATION_OWNED_BY_RUN` and nothing is stored.",
          tags: ["Conversations"],
        },
      },
      async ({ params, body, auth }) =>
        await withRepoConversationView(
          Result.unwrap(
            await actOnTaskAndAdvance(
              sendMessage,
              {
                ...conversationIdParamsSchema.parse(params),
                ...sendConversationMessageBodySchema.parse(body),
              },
              { ...appContext, userAuthz: auth.userAuthz },
            ),
          ),
          auth.userAuthz.actorId,
          appContext,
        ),
    )
    .post(
      "/conversations/:conversationId/retry",
      {
        params: conversationIdParamsSchema,
        body: retryRepoConversationBodySchema,
        response: responseSchemas({
          200: conversationSchema,
          ...errorResponses,
        }),
        detail: {
          operationId: "retryProjectConversation",
          description:
            "Retries the conversation's latest Task, as `POST /tasks/:taskId/retry` does: attempt n+1 of its last turn, after a failure or a Cancel. `expectedLatestRunId` must be that Task's latest run (`latestRun.id`); a stale value gets 409, so repeating a retry makes one new run. A Task that succeeded isn't retried (422 `TASK_NOT_RETRYABLE`): send a message instead. Requires `executions:write`. 404 when the conversation has no Task.",
          tags: ["Conversations"],
        },
      },
      async ({ params, body, auth }) => {
        const { conversationId } = conversationIdParamsSchema.parse(params);
        Result.unwrap(
          await retryRepoConversation(
            {
              conversationId,
              ...retryRepoConversationBodySchema.parse(body),
            },
            { ...appContext, userAuthz: auth.userAuthz },
          ),
        );
        return await conversationFor(
          appContext,
          auth.userAuthz,
          conversationId,
        );
      },
    )
    .delete(
      "/conversations/:conversationId",
      {
        params: conversationIdParamsSchema,
        response: responseSchemas({ 204: z.null(), ...errorResponses }),
        detail: {
          operationId: "deleteProjectConversation",
          description:
            "Deletes a chat in any state, with its transcript, Task, runs, logs, sessions, artifacts and notifications; stored objects are removed after. Returns 204. Requires `executions:write`, or being its creator with `comments:write`. 404 when the conversation isn't a chat.",
          tags: ["Conversations"],
        },
      },
      async ({ params, auth }) => {
        Result.unwrap(
          await deleteRepoConversation(
            conversationIdParamsSchema.parse(params),
            {
              ...appContext,
              userAuthz: auth.userAuthz,
            },
          ),
        );
        return new Response(null, { status: 204 });
      },
    );

export const createConversationRoutes = (appContext: AppContext) =>
  new Elysia()
    .use(createConversationReadRoutes(appContext))
    .use(createConversationWriteRoutes(appContext));
