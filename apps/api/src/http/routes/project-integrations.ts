import { Elysia } from "elysia";
import { z } from "zod";
import type { AppContext } from "@scarn/core/lib/di";
import {
  parseUuidV7,
  uuidV7Schema,
} from "@scarn/core/common/contracts/uuid-v7";
import { CoreValidationError } from "@scarn/core/lib/errors";
import { isSlackIntegration } from "@scarn/core/integrations/project-integration/domain/project-integration-entity";
import { createProjectIntegration } from "@scarn/core/integrations/project-integration/application/create-project-integration";
import { listProjectIntegrations } from "@scarn/core/integrations/project-integration/application/list-project-integrations";
import { deleteProjectIntegration } from "@scarn/core/integrations/project-integration/application/delete-project-integration";
import {
  issueTrackerIntegrationToContract,
  projectIntegrationEntityToContract,
} from "@scarn/core/integrations/project-integration/application/project-integration-contract-mapper";
import {
  createProjectIntegrationInputSchema,
  issueTrackerProjectIntegrationSchema,
  projectIntegrationSchema,
} from "@scarn/core/integrations/project-integration/contracts/project-integration-contracts";
import { runProjectIntegrationSync } from "@scarn/core/integrations/github-ingest/application/run-project-integration-sync";
import { upsertWorkItems } from "@scarn/core/work-items/work-item/application/upsert-work-item";
import { integrationCredentialChoiceSchema } from "@scarn/core/secrets/secret/contracts/secret-contracts";
import { deleteSlackIntegration } from "@scarn/core/integrations/slack-installation/application/delete-slack-integration";
import { getDb } from "@scarn/core/lib/db";
import { getGitHubAppConfig, getSlackAppConfig } from "@scarn/identity";
import { apiErrorResponseSchema } from "../../contracts";
import { createAuthenticated } from "./authenticated";
import { responseSchemas } from "../response-schemas";
import {
  projectDeliveryListSchema,
  projectDeliveryQuerySchema,
} from "@scarn/core/integrations/inbound-events/contracts/project-delivery-contracts";
import { projectIntegrationReadinessSchema } from "@scarn/core/integrations/project-integration/contracts/integration-readiness-contracts";
import {
  integrationRuleStatuses,
  listWaitingIntegrationAutomations,
} from "@scarn/core/pipeline-definitions/automation/application/integration-rule-checks";

/**
 * `slackUninstall`: removing the workspace's last Slack integration also
 * removes the app from the workspace, best effort: `confirmed` when Slack
 * removed it, `unconfirmed` when that couldn't be confirmed; null otherwise.
 */
const deleteProjectIntegrationResultSchema = z.object({
  slackUninstall: z.enum(["confirmed", "unconfirmed"]).nullable(),
});

const projectIntegrationListParamsSchema = z.object({
  projectId: uuidV7Schema,
});

const projectIntegrationItemParamsSchema = z.object({
  projectId: uuidV7Schema,
  integrationId: uuidV7Schema,
});

export const createProjectIntegrationRoutes = (appContext: AppContext) =>
  new Elysia()
    .use(createAuthenticated(appContext.createUserAuthorizationService))
    .get(
      "/projects/:projectId/deliveries",
      {
        params: projectIntegrationListParamsSchema,
        query: projectDeliveryQuerySchema,
        response: responseSchemas({
          200: projectDeliveryListSchema,
          401: apiErrorResponseSchema,
          403: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
          422: apiErrorResponseSchema,
          500: apiErrorResponseSchema,
        }),
        detail: {
          operationId: "listProjectDeliveries",
          tags: ["ProjectIntegrations"],
        },
      },
      async ({ params, query, auth }) => {
        const { projectId } = projectIntegrationListParamsSchema.parse(params);
        await auth.userAuthz.requireProjectMember(projectId);
        await auth.userAuthz.requireProjectPermission({
          projectId,
          permission: "executions:read",
        });
        const integrations =
          await appContext.projectIntegrationRepo.listByProjectId(projectId);
        return appContext.inboundEventRepo.listProjectDeliveries(
          projectId,
          {
            github: integrations.flatMap((integration) =>
              integration.kind === "github_app"
                ? [
                    {
                      installationId: integration.installationId,
                      repoIds: integration.scope.repos.map((repo) => repo.id),
                    },
                  ]
                : [],
            ),
            slack: integrations.flatMap((integration) =>
              integration.kind === "slack"
                ? [
                    {
                      teamId: integration.scope.teamId,
                      channelIds: integration.scope.channels.map(
                        (channel) => channel.channelId,
                      ),
                    },
                  ]
                : [],
            ),
          },
          projectDeliveryQuerySchema.parse(query),
        );
      },
    )
    .get(
      "/projects/:projectId/integrations/readiness",
      {
        params: projectIntegrationListParamsSchema,
        response: responseSchemas({
          200: projectIntegrationReadinessSchema,
          401: apiErrorResponseSchema,
          403: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
          422: apiErrorResponseSchema,
          500: apiErrorResponseSchema,
        }),
        detail: {
          operationId: "getProjectIntegrationReadiness",
          tags: ["ProjectIntegrations"],
        },
      },
      async ({ params, auth }) => {
        const { projectId } = projectIntegrationListParamsSchema.parse(params);
        await auth.userAuthz.requireProjectMember(projectId);
        await auth.userAuthz.requireProjectPermission({
          projectId,
          permission: "executions:read",
        });
        const automations =
          await appContext.automationRepo.listByProjectId(projectId);
        return {
          automations: await Promise.all(
            automations.flatMap(({ automation, latestVersion }) =>
              automation.scope === "project" && latestVersion
                ? [
                    (async () => ({
                      id: automation.id,
                      key: automation.key,
                      title: automation.title,
                      enabled: automation.enabled,
                      statuses: await integrationRuleStatuses(
                        projectId,
                        latestVersion.document,
                        appContext,
                      ),
                    }))(),
                  ]
                : [],
            ),
          ),
          integrations: await Promise.all(
            (["github_app", "slack"] as const).map(async (kind) => ({
              kind,
              waitingAutomations: await listWaitingIntegrationAutomations(
                projectId,
                kind,
                appContext,
              ),
            })),
          ),
        };
      },
    )
    .get(
      "/projects/:projectId/integrations",
      {
        params: projectIntegrationListParamsSchema,
        response: responseSchemas({
          200: z.array(projectIntegrationSchema),
          401: apiErrorResponseSchema,
          403: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
          422: apiErrorResponseSchema,
          500: apiErrorResponseSchema,
        }),
        detail: {
          operationId: "listProjectIntegrations",
          tags: ["ProjectIntegrations"],
        },
      },
      async ({ params, auth }) => {
        const { projectId } = projectIntegrationListParamsSchema.parse(params);
        await auth.userAuthz.requireProjectPermission({
          projectId,
          permission: "work-items:read",
        });

        const integrations = await listProjectIntegrations(
          projectId,
          appContext.projectIntegrationRepo,
        );
        const installations = new Map(
          (
            await appContext.slackInstallationRepo.findByIds(
              integrations
                .filter(isSlackIntegration)
                .map((integration) => parseUuidV7(integration.installationRef)),
            )
          ).map((installation) => [installation.id as string, installation]),
        );
        const withThreads =
          await appContext.slackThreadRepo.listIntegrationIdsWithThreads(
            integrations
              .filter(isSlackIntegration)
              .map((integration) => integration.id),
          );
        const now = appContext.timeProvider.now();
        return integrations.map((integration) =>
          projectIntegrationEntityToContract(integration, now, {
            installation: isSlackIntegration(integration)
              ? (installations.get(integration.installationRef) ?? null)
              : null,
            firstMentionAccepted: withThreads.has(integration.id),
          }),
        );
      },
    )
    .post(
      "/projects/:projectId/integrations",
      {
        params: projectIntegrationListParamsSchema,
        body: z.any(),
        response: responseSchemas({
          200: issueTrackerProjectIntegrationSchema,
          400: apiErrorResponseSchema,
          401: apiErrorResponseSchema,
          403: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
          422: apiErrorResponseSchema,
          500: apiErrorResponseSchema,
        }),
        detail: {
          operationId: "createProjectIntegration",
          tags: ["ProjectIntegrations"],
        },
      },
      async ({ params, body, auth }) => {
        const { projectId } = projectIntegrationListParamsSchema.parse(params);
        await auth.userAuthz.requireProjectPermission({
          projectId,
          permission: "integrations:write",
        });

        const parsed = createProjectIntegrationInputSchema.safeParse(body);
        if (!parsed.success) {
          throw new CoreValidationError(
            "Invalid project integration input",
            "PROJECT_INTEGRATION_INPUT_INVALID",
          );
        }

        const created = await createProjectIntegration(
          { ...parsed.data, projectId },
          appContext.projectIntegrationRepo,
        );

        return issueTrackerIntegrationToContract(
          created,
          appContext.timeProvider.now(),
        );
      },
    )
    .post(
      "/projects/:projectId/integrations/:integrationId/sync",
      {
        params: projectIntegrationItemParamsSchema,
        body: integrationCredentialChoiceSchema.optional(),
        response: responseSchemas({
          200: z.object({
            totalUpserted: z.number().int(),
            perSource: z.array(
              z.object({
                key: z.string(),
                totalSeen: z.number().int(),
                totalUpserted: z.number().int(),
              }),
            ),
            // GitHub-only relationship-ingestion counts; absent on the Jira
            // branch's return.
            parentLinksApplied: z.number().int().optional(),
            parentLinksSkipped: z.number().int().optional(),
            blocksCreated: z.number().int().optional(),
            blocksSkipped: z.number().int().optional(),
          }),
          400: apiErrorResponseSchema,
          401: apiErrorResponseSchema,
          403: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
          422: apiErrorResponseSchema,
          500: apiErrorResponseSchema,
          502: apiErrorResponseSchema,
        }),
        detail: {
          operationId: "syncProjectIntegration",
          tags: ["ProjectIntegrations"],
        },
      },
      async ({ params, body, auth }) => {
        const { projectId, integrationId } =
          projectIntegrationItemParamsSchema.parse(params);

        const githubApp = getGitHubAppConfig();

        const result = await runProjectIntegrationSync(
          {
            projectId,
            integrationId,
            githubApp: githubApp
              ? {
                  appId: githubApp.appId,
                  privateKey: githubApp.privateKey ?? "",
                }
              : { appId: "", privateKey: "" },
            credential: body,
            cause: "manual",
          },
          {
            userAuthz: auth.userAuthz,
            projectIntegrationRepo: appContext.projectIntegrationRepo,
            workItemRepo: appContext.workItemRepo,
            workItemBlockRepo: appContext.workItemBlockRepo,
            workItemEvents: appContext.workItemEvents,
            githubRelationshipPendingRefRepo:
              appContext.githubRelationshipPendingRefRepo,
            upsertWorkItems: (items, workItemEvents) =>
              upsertWorkItems(items, {
                ...appContext,
                userAuthz: auth.userAuthz,
                workItemEvents,
              }),
            secretRepo: appContext.secretRepo,
            secretCipher: appContext.secretCipher,
            timeProvider: appContext.timeProvider,
            logger: appContext.logger,
          },
        );

        return result;
      },
    )
    .delete(
      "/projects/:projectId/integrations/:integrationId",
      {
        params: projectIntegrationItemParamsSchema,
        response: responseSchemas({
          200: deleteProjectIntegrationResultSchema,
          401: apiErrorResponseSchema,
          403: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
          422: apiErrorResponseSchema,
          500: apiErrorResponseSchema,
        }),
        detail: {
          operationId: "deleteProjectIntegration",
          tags: ["ProjectIntegrations"],
        },
      },
      async ({ params, auth }) => {
        const { projectId, integrationId } =
          projectIntegrationItemParamsSchema.parse(params);
        await auth.userAuthz.requireProjectPermission({
          projectId,
          permission: "integrations:write",
        });

        const integration =
          await appContext.projectIntegrationRepo.findById(integrationId);
        if (
          integration?.projectId === projectId &&
          isSlackIntegration(integration)
        ) {
          const { uninstall } = await deleteSlackIntegration(integration, {
            projectIntegrationRepo: appContext.projectIntegrationRepo,
            slackInstallationRepo: appContext.slackInstallationRepo,
            slackBotTokens: appContext.slackBotTokens,
            slackWebApi: appContext.slackWebApi,
            slackApp: appContext.slackAppConfig
              ? appContext.slackAppConfig()
              : getSlackAppConfig(),
            transaction: (run) => getDb().transaction(run),
            logger: appContext.logger,
          });
          return { slackUninstall: uninstall };
        }

        await deleteProjectIntegration(
          integrationId,
          projectId,
          appContext.projectIntegrationRepo,
        );

        return { slackUninstall: null };
      },
    );
