import { Elysia } from "elysia";
import { AnalyticsEvents } from "@scarn/observability/analytics/events";
import { z } from "zod";
import { getBetterAuthSecret, getSlackAppConfig } from "@scarn/identity";
import type { AppContext } from "@scarn/core/lib/di";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { CoreError } from "@scarn/core/lib/errors";
import {
  parseUuidV7,
  uuidV7Schema,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import {
  listSlackChannelsQuerySchema,
  slackChannelListSchema,
  slackIntegrationDetailSchema,
  updateSlackIntegrationBodySchema,
  updateSlackIntegrationResultSchema,
} from "@scarn/core/integrations/project-integration/contracts/slack-integration-contracts";
import { startSlackInstall } from "@scarn/core/integrations/slack-installation/application/start-slack-install";
import {
  completeSlackInstall,
  type CompleteSlackInstallOutcome,
} from "@scarn/core/integrations/slack-installation/application/complete-slack-install";
import { listSlackChannels } from "@scarn/core/integrations/slack-installation/application/list-slack-channels";
import { getSlackIntegration } from "@scarn/core/integrations/slack-installation/application/get-slack-integration";
import { updateSlackIntegration } from "@scarn/core/integrations/slack-installation/application/update-slack-integration";
import type { SlackAppCredentials } from "@scarn/core/integrations/slack-installation/domain/slack-app-scopes";
import { apiErrorResponseSchema } from "../../contracts";
import { responseSchemas } from "../response-schemas";
import { createAuthenticated } from "./authenticated";
import { appOrigin, appRedirectUrl } from "./app-redirect";
import {
  defaultInstallFlowDeps,
  resolveProjectSettingsPath,
  type GitHubInstallFlowDeps,
} from "./github-install-flow";
import { safeReturnToPath } from "./install-state";
import { stdErrors } from "./task-run-route-helpers";

export type SlackInstallFlowDeps = Pick<
  GitHubInstallFlowDeps,
  "getSessionUserId"
>;

const slackNotFound = () =>
  new CoreError({ code: "NOT_FOUND", message: "Not found", status: 404 });

const slackApp = (appContext: AppContext): SlackAppCredentials | null =>
  appContext.slackAppConfig ? appContext.slackAppConfig() : getSlackAppConfig();

const requireSlackApp = (appContext: AppContext): SlackAppCredentials => {
  const config = slackApp(appContext);
  if (!config) throw slackNotFound();
  return config;
};

const callbackUrl = (appContext: AppContext, request: Request): string =>
  appContext.apiBaseUrl
    ? `${appContext.apiBaseUrl}/integrations/slack/callback`
    : new URL("callback", request.url).toString();

const transaction = <T>(run: (tx: DbExecutor) => Promise<T>): Promise<T> =>
  getDb().transaction(run);

const redirectAfterInstall = async (
  request: Request,
  appContext: AppContext,
  target: { projectId: UuidV7; returnTo: string | null } | null,
  params: Record<string, string>,
): Promise<Response> => {
  const safe = target?.returnTo ? safeReturnToPath(target.returnTo) : null;
  const path =
    safe ??
    (target
      ? await resolveProjectSettingsPath(appContext, target.projectId)
      : "/");
  let url = appRedirectUrl(appContext, request, path, params);
  if (url.origin !== appOrigin(appContext, request)) {
    url = appRedirectUrl(appContext, request, "/", params);
  }
  return Response.redirect(url, 302);
};

const outcomeRedirect = async (
  request: Request,
  appContext: AppContext,
  result: CompleteSlackInstallOutcome,
): Promise<Response> => {
  switch (result.outcome) {
    case "connected":
      return await redirectAfterInstall(request, appContext, result, {
        slack: "connected",
        integrationId: result.integrationId,
      });
    case "cancelled":
      return await redirectAfterInstall(request, appContext, result, {
        slack: "cancelled",
        message: "Cancelled",
      });
    case "rejected":
      return await redirectAfterInstall(request, appContext, result.target, {
        slack: "error",
        slack_error: result.reason,
      });
  }
};

const projectParamsSchema = z.object({ projectId: uuidV7Schema });
const integrationParamsSchema = z.object({
  projectId: uuidV7Schema,
  integrationId: uuidV7Schema,
});

const createSlackInstallRoutes = (
  appContext: AppContext,
  deps: SlackInstallFlowDeps,
) =>
  new Elysia()
    .get(
      "/integrations/slack/install",
      {
        detail: {
          operationId: "beginSlackInstall",
          tags: ["SlackIntegrations"],
          description:
            "Starts adding the Slack app to a workspace for `projectId`: redirects to Slack's authorize page with a signed, single-use `state` (10 minutes). `returnTo` is a same-origin path to land on afterwards. Requires `integrations:write`. 404 when Slack isn't configured.",
        },
      },
      async ({ request }) => {
        const slack = requireSlackApp(appContext);
        const sessionUserId = await deps.getSessionUserId(request);
        if (!sessionUserId) {
          return Response.redirect(
            appRedirectUrl(appContext, request, "/login"),
            302,
          );
        }
        const url = new URL(request.url);
        let projectId: UuidV7;
        try {
          projectId = parseUuidV7(url.searchParams.get("projectId") ?? "");
        } catch {
          return Response.json({ error: "projectId invalid" }, { status: 400 });
        }
        const returnToParam = url.searchParams.get("returnTo");
        const authorizeUrl = await startSlackInstall(
          {
            projectId,
            returnTo:
              returnToParam === null ? null : safeReturnToPath(returnToParam),
          },
          {
            userAuthz: appContext.createUserAuthorizationService(
              parseUuidV7(sessionUserId),
            ),
            timeProvider: appContext.timeProvider,
            clientId: slack.clientId,
            stateSecret: getBetterAuthSecret(),
            redirectUri: callbackUrl(appContext, request),
          },
        );
        return Response.redirect(authorizeUrl, 302);
      },
    )
    .get(
      "/integrations/slack/callback",
      {
        detail: {
          operationId: "completeSlackInstall",
          tags: ["SlackIntegrations"],
          description:
            "Slack's OAuth redirect back. Checks `state`, exchanges `code`, stores the workspace's installation and connects the project with no channels, then redirects to `returnTo` (or the project's settings) with `slack=connected|cancelled|error`. 404 when Slack isn't configured.",
        },
      },
      async ({ request }) => {
        const slack = requireSlackApp(appContext);
        const sessionUserId = await deps.getSessionUserId(request);
        if (!sessionUserId) {
          return Response.redirect(
            appRedirectUrl(appContext, request, "/login"),
            302,
          );
        }
        const url = new URL(request.url);
        const result = await completeSlackInstall(
          {
            sessionUserId: parseUuidV7(sessionUserId),
            state: url.searchParams.get("state"),
            code: url.searchParams.get("code"),
            error: url.searchParams.get("error"),
          },
          {
            createUserAuthz: appContext.createUserAuthorizationService,
            timeProvider: appContext.timeProvider,
            slackWebApi: appContext.slackWebApi,
            slackInstallationRepo: appContext.slackInstallationRepo,
            slackInstallStateNonces: appContext.slackInstallStateNonces,
            slackBotTokens: appContext.slackBotTokens,
            projectIntegrationRepo: appContext.projectIntegrationRepo,
            transaction,
            clientId: slack.clientId,
            clientSecret: slack.clientSecret,
            stateSecret: getBetterAuthSecret(),
            redirectUri: callbackUrl(appContext, request),
          },
        );
        if (result.outcome === "connected") {
          appContext.analytics.capture(
            sessionUserId,
            AnalyticsEvents.SlackAppInstalled,
            {
              intent: result.newIntegration ? "connect" : "reconnect",
              new_installation: result.newInstallation,
            },
          );
        }
        return await outcomeRedirect(request, appContext, result);
      },
    );

const createSlackProjectRoutes = (appContext: AppContext) =>
  new Elysia()
    .derive(() => {
      requireSlackApp(appContext);
      return {};
    })
    .use(createAuthenticated(appContext.createUserAuthorizationService))
    .get(
      "/projects/:projectId/integrations/slack/channels",
      {
        params: projectParamsSchema,
        query: listSlackChannelsQuerySchema,
        response: responseSchemas({
          200: slackChannelListSchema,
          404: apiErrorResponseSchema,
          409: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "listSlackChannels",
          tags: ["SlackIntegrations"],
          description:
            "The channels the Slack integration's picker offers: public channels plus private channels the bot is in, not archived. `mappedElsewhere` marks channels another project listens in. `integrationId` picks the integration; without it, the project's Slack integration. Requires `integrations:write`. 409 when the app was removed from the workspace; 404 when Slack isn't configured.",
        },
      },
      async ({ params, query, auth }) => {
        const { projectId } = projectParamsSchema.parse(params);
        const integrationId = query.integrationId
          ? parseUuidV7(query.integrationId)
          : null;
        return await listSlackChannels(
          { projectId, integrationId },
          {
            userAuthz: auth.userAuthz,
            projectIntegrationRepo: appContext.projectIntegrationRepo,
            slackInstallationRepo: appContext.slackInstallationRepo,
            slackBotTokens: appContext.slackBotTokens,
            slackWebApi: appContext.slackWebApi,
          },
        );
      },
    )
    .get(
      "/projects/:projectId/integrations/:integrationId/slack",
      {
        params: integrationParamsSchema,
        response: responseSchemas({
          200: slackIntegrationDetailSchema,
          404: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "getSlackIntegration",
          tags: ["SlackIntegrations"],
          description:
            "The Slack integration with each channel's live state from Slack (`isMember`, `isPrivate`, `isArchived`; `setup.botInChannels`), and `effective`, the config a new thread starts with. Requires `integrations:read`. 404 when Slack isn't configured.",
        },
      },
      async ({ params, auth }) =>
        await getSlackIntegration(integrationParamsSchema.parse(params), {
          userAuthz: auth.userAuthz,
          timeProvider: appContext.timeProvider,
          projectRepo: appContext.projectRepo,
          projectIntegrationRepo: appContext.projectIntegrationRepo,
          slackInstallationRepo: appContext.slackInstallationRepo,
          slackThreadRepo: appContext.slackThreadRepo,
          slackBotTokens: appContext.slackBotTokens,
          slackWebApi: appContext.slackWebApi,
        }),
    )
    .patch(
      "/projects/:projectId/integrations/:integrationId/slack",
      {
        params: integrationParamsSchema,
        body: updateSlackIntegrationBodySchema,
        response: responseSchemas({
          200: updateSlackIntegrationResultSchema,
          404: apiErrorResponseSchema,
          409: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "updateSlackIntegration",
          tags: ["SlackIntegrations"],
          description:
            "Replaces the Slack integration's channels (the whole list; `join: true` joins a public channel now, a failure is reported in `joins` with Slack's reason), its settings (a chat config override; an absent field is \"Use project default\"), or both. Settings apply to new threads only. Requires `integrations:write`. 409 `SLACK_CHANNEL_ALREADY_MAPPED` when another project listens in a channel (`meta.project` names it only to its members); 422 when a channel can't be found or the settings can't run.",
        },
      },
      async ({ params, body, auth }) =>
        await updateSlackIntegration(
          { ...integrationParamsSchema.parse(params), body },
          {
            userAuthz: auth.userAuthz,
            timeProvider: appContext.timeProvider,
            projectRepo: appContext.projectRepo,
            projectIntegrationRepo: appContext.projectIntegrationRepo,
            slackInstallationRepo: appContext.slackInstallationRepo,
            slackThreadRepo: appContext.slackThreadRepo,
            slackBotTokens: appContext.slackBotTokens,
            slackWebApi: appContext.slackWebApi,
            environmentRepo: appContext.environmentRepo,
            concurrencyGroupRepo: appContext.concurrencyGroupRepo,
            analytics: appContext.analytics,
            transaction,
          },
        ),
    );

/**
 * The Slack app's install flow and a project's Slack integration (Phase 3
 * of `docs/plans/slack-integration.md`). Every route answers 404 when Slack
 * isn't configured.
 */
export const createSlackIntegrationRoutes = (
  appContext: AppContext,
  deps: SlackInstallFlowDeps = defaultInstallFlowDeps,
) =>
  new Elysia()
    .use(createSlackInstallRoutes(appContext, deps))
    .use(createSlackProjectRoutes(appContext));
