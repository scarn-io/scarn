import { Elysia } from "elysia";
import { z } from "zod";
import type { AppContext } from "@scarn/core/lib/di";
import { Result } from "@scarn/core/lib/result";
import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";
import { getProjectChatDefaults } from "@scarn/core/conversations/chat-config/application/get-project-chat-defaults";
import { updateProjectChatDefaults } from "@scarn/core/conversations/chat-config/application/update-project-chat-defaults";
import {
  projectChatDefaultsSchema,
  updateProjectChatDefaultsBodySchema,
} from "@scarn/core/conversations/chat-config/contracts/chat-defaults-contracts";
import { apiErrorResponseSchema } from "../../contracts";
import { responseSchemas } from "../response-schemas";
import { createAuthenticated } from "./authenticated";
import { stdErrors } from "./task-run-route-helpers";

const projectParamsSchema = z.object({ projectId: uuidV7Schema });

/**
 * A project's chat defaults (decision 11 of `docs/plans/explicit-chats.md`):
 * the chat config every new chat inherits field by field. Reading needs
 * `settings:read`, changing `settings:write`.
 */
export const createProjectChatDefaultsRoutes = (appContext: AppContext) =>
  new Elysia()
    .use(createAuthenticated(appContext.createUserAuthorizationService))
    .get(
      "/projects/:projectId/chat-defaults",
      {
        params: projectParamsSchema,
        response: responseSchemas({
          200: projectChatDefaultsSchema,
          404: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "getProjectChatDefaults",
          tags: ["Projects"],
          description:
            "The project's chat defaults as stored (`chatDefaults`, null when every field is the built-in default; an absent field inherits), the config a new chat gets from them (`effective`), and the surfaces that inherit them (`inheritedBy`). Requires `settings:read`.",
        },
      },
      async ({ params, auth }) =>
        Result.unwrap(
          await getProjectChatDefaults(projectParamsSchema.parse(params), {
            userAuthz: auth.userAuthz,
            projectRepo: appContext.projectRepo,
          }),
        ),
    )
    .patch(
      "/projects/:projectId/chat-defaults",
      {
        params: projectParamsSchema,
        body: updateProjectChatDefaultsBodySchema,
        response: responseSchemas({
          200: projectChatDefaultsSchema,
          404: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "updateProjectChatDefaults",
          tags: ["Projects"],
          description:
            "Replaces the project's chat defaults. `{ chatDefaults: layer }` stores the layer: an absent field inherits the built-in default and an explicit null means none (or Scarn's built-in prompt); `{ chatDefaults: null }` resets every field. Returns the same shape as `GET`. Changes apply to new conversations only. Requires `settings:write`. 422 when an environment or group doesn't exist, a group is `per: workItem`, a grant isn't `project`-scoped, or the base branch needs a variable the environment lacks.",
        },
      },
      async ({ params, body, auth }) =>
        Result.unwrap(
          await updateProjectChatDefaults(
            { projectId: projectParamsSchema.parse(params).projectId, body },
            {
              userAuthz: auth.userAuthz,
              projectRepo: appContext.projectRepo,
              environmentRepo: appContext.environmentRepo,
              concurrencyGroupRepo: appContext.concurrencyGroupRepo,
              timeProvider: appContext.timeProvider,
            },
          ),
        ),
    );
