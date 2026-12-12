import { Elysia } from "elysia";
import { AnalyticsEvents } from "@scarn/observability/analytics/events";
import { getGitHubAppConfig, getGitHubAppWebhookSecret } from "@scarn/identity";
import type { AppContext } from "@scarn/core/lib/di";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { createProjectIntegration } from "@scarn/core/integrations/project-integration/application/create-project-integration";
import { upsertGitHubInstallation } from "@scarn/core/integrations/github-installation/application/upsert-github-installation";
import { receiveInboundEvent } from "@scarn/core/integrations/inbound-events/application/receive-inbound-event";
import { createGitHubEventReceiveAdapter } from "@scarn/core/integrations/github-events/application/github-event-receive-adapter";
import {
  processGitHubEvent,
  type ProcessGitHubEventDeps,
} from "@scarn/core/integrations/github-events/application/process-github-event";
import { getDb } from "@scarn/core/lib/db";
import { scheduleBackgroundTask } from "@scarn/core/lib/background-tasks";
import { runWithOutboxKickCollector } from "@scarn/core/lib/outbox/outbox-kick-collector";
import { runWithWorkNotifyScope } from "@scarn/core/tasks/task-run/application/work-notifier";
import { SystemAuthorizationService } from "@scarn/core/access/authorization/infra/system-authorization-service";
import {
  defaultInstallFlowDeps,
  redirectToProject,
  redirectToProjectsNew,
  type GitHubInstallFlowDeps,
} from "./github-install-flow";
import { appRedirectUrl } from "./app-redirect";
import { createGitHubInstallationRepoRoutes } from "./github-installation-repos";
import {
  InstallStateError,
  safeReturnToPath,
  signInstallState,
  verifyInstallState,
} from "./install-state";

export const GITHUB_EVENT_MAX_BODY_BYTES = 1024 * 1024;

/** Enforces the bound even for chunked or forged Content-Length deliveries. */
export const readBoundedGitHubBody = async (request: Request): Promise<string | null> => {
  if (Number(request.headers.get("content-length")) > GITHUB_EVENT_MAX_BODY_BYTES) return null;
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      length += chunk.value.byteLength;
      if (length > GITHUB_EVENT_MAX_BODY_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(chunk.value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(body);
};

export const githubEventProcessingDeps = (
  appContext: AppContext,
): ProcessGitHubEventDeps => ({
  inboundEventRepo: appContext.inboundEventRepo,
  githubInstallationRepo: appContext.githubInstallationRepo,
  projectIntegrationRepo: appContext.projectIntegrationRepo,
  timeProvider: appContext.timeProvider,
  automation: {
    automationRepo: appContext.automationRepo,
    automationEventRuleRepo: appContext.automationEventRuleRepo,
    fireRule: appContext,
  },
  issueSync: {
    userAuthz: new SystemAuthorizationService(appContext.projectRepo),
    workItemRepo: appContext.workItemRepo,
    workItemBlockRepo: appContext.workItemBlockRepo,
    workItemEvents: appContext.workItemEvents,
    timeProvider: appContext.timeProvider,
  },
  transaction: (run) => {
    let committed = false;
    return runWithWorkNotifyScope(
      {
        notify: (projectId) =>
          committed
            ? appContext.workSignal.notify(projectId)
            : Promise.resolve(),
      },
      appContext.logger,
      () =>
        runWithOutboxKickCollector(async () => {
          const result = await getDb().transaction(run);
          committed = true;
          try {
            appContext.outbox.kickAfterCommit();
          } catch (error) {
            appContext.logger.warn({ err: error }, "github outbox kick failed");
          }
          return result;
        }),
    );
  },
});

export const createGitHubIntegrationRoutes = (
  appContext: AppContext,
  deps: GitHubInstallFlowDeps = defaultInstallFlowDeps,
  processReceivedEvent: (id: UuidV7) => Promise<unknown> = (id) =>
    processGitHubEvent(id, githubEventProcessingDeps(appContext)),
) =>
  new Elysia()
    .get(
      "/integrations/github/install",
      {
        detail: {
          operationId: "beginGitHubAppInstall",
          tags: ["GitHubIntegrations"],
        },
      },
      async ({ request }) => {
        const sessionUserId = await deps.getSessionUserId(request);
        if (!sessionUserId) {
          return Response.redirect(
            appRedirectUrl(appContext, request, "/login"),
            302,
          );
        }

        const url = new URL(request.url);
        const projectIdParam = url.searchParams.get("projectId");
        const returnToParam = url.searchParams.get("returnTo");
        const returnTo =
          returnToParam === null
            ? undefined
            : (safeReturnToPath(returnToParam) ?? undefined);

        let projectId: UuidV7 | undefined;
        if (projectIdParam) {
          try {
            projectId = parseUuidV7(projectIdParam);
          } catch {
            return Response.json(
              { error: "projectId invalid" },
              { status: 400 },
            );
          }
        }

        const github = getGitHubAppConfig();
        if (!github) {
          return Response.json(
            { error: "GitHub App not configured" },
            { status: 400 },
          );
        }

        const state = projectId
          ? signInstallState({ intent: "link", projectId })
          : signInstallState({ intent: "create", returnTo });
        const installUrl = `https://github.com/apps/${github.appSlug}/installations/new?state=${encodeURIComponent(state)}`;
        return Response.redirect(installUrl, 302);
      },
    )
    .get(
      "/integrations/github/callback",
      {
        detail: {
          operationId: "completeGitHubAppInstall",
          tags: ["GitHubIntegrations"],
        },
      },
      async ({ request }) => {
        const sessionUserId = await deps.getSessionUserId(request);
        if (!sessionUserId) {
          return Response.redirect(
            appRedirectUrl(appContext, request, "/login"),
            302,
          );
        }

        const url = new URL(request.url);
        const installationId = url.searchParams.get("installation_id");
        const state = url.searchParams.get("state");
        if (!installationId || !state) {
          return Response.redirect(
            appRedirectUrl(appContext, request, "/", {
              error: "missing_params",
            }),
            302,
          );
        }

        let claims;
        try {
          claims = verifyInstallState(state);
        } catch (error) {
          const reason =
            error instanceof InstallStateError ? error.reason : "invalid_state";
          return Response.redirect(
            appRedirectUrl(appContext, request, "/", { error: reason }),
            302,
          );
        }

        const userId = parseUuidV7(sessionUserId);

        if (claims.intent === "create") {
          const github = getGitHubAppConfig();
          if (!github?.privateKey) {
            return redirectToProjectsNew(
              request,
              appContext,
              { error: "github_app_not_configured" },
              claims.returnTo,
            );
          }

          const metadata = await deps.fetchInstallationMetadata({
            appId: github.appId,
            privateKey: github.privateKey,
            installationId,
          });

          // No project exists yet on this path — just attribute the
          // installation to the installing user (even when it has zero
          // repositories, so it still appears grouped under its account in
          // the repo picker) and send them back to finish creating a project.
          const { created } = await upsertGitHubInstallation(
            {
              installationId,
              accountLogin: metadata.accountLogin,
              accountType: metadata.accountType,
              targetType: metadata.targetType,
              selectedRepositories: metadata.repositories,
              grants: metadata.grants,
              installedByUserId: userId,
            },
            appContext.githubInstallationRepo,
          );
          appContext.analytics.capture(
            userId,
            AnalyticsEvents.GithubAppInstalled,
            { intent: "create", new_installation: created },
          );

          return redirectToProjectsNew(
            request,
            appContext,
            { installation: "connected" },
            claims.returnTo,
          );
        }

        const projectId = parseUuidV7(claims.projectId);
        const userAuthz = appContext.createUserAuthorizationService(userId);
        await userAuthz.requireProjectPermission({
          projectId,
          permission: "integrations:write",
        });

        const github = getGitHubAppConfig();
        if (!github?.privateKey) {
          return await redirectToProject(request, appContext, projectId, {
            error: "github_app_not_configured",
          });
        }

        const metadata = await deps.fetchInstallationMetadata({
          appId: github.appId,
          privateKey: github.privateKey,
          installationId,
        });

        const { created } = await upsertGitHubInstallation(
          {
            installationId,
            accountLogin: metadata.accountLogin,
            accountType: metadata.accountType,
            targetType: metadata.targetType,
            selectedRepositories: metadata.repositories,
            grants: metadata.grants,
          },
          appContext.githubInstallationRepo,
        );
        appContext.analytics.capture(
          userId,
          AnalyticsEvents.GithubAppInstalled,
          {
            intent: "link",
            new_installation: created,
          },
        );

        if (metadata.repositories.length === 0) {
          return await redirectToProject(request, appContext, projectId, {
            integration: "no_repositories",
          });
        }

        try {
          await createProjectIntegration(
            {
              projectId,
              kind: "github_app",
              installationId,
              externalScope: { repos: metadata.repositories },
            },
            appContext.projectIntegrationRepo,
          );
        } catch (error) {
          const code =
            error && typeof error === "object" && "code" in error
              ? error.code
              : null;
          if (code !== "PROJECT_INTEGRATION_DUPLICATE") {
            throw error;
          }
        }

        return await redirectToProject(request, appContext, projectId, {
          integration: "connected",
        });
      },
    )
    .post(
      "/integrations/github/webhook",
      {
        parse: "none",
        detail: {
          operationId: "handleGitHubWebhook",
          tags: ["GitHubIntegrations"],
        },
      },
      /** Acknowledge only after durable receipt; the sweep recovers lost work. */
      async ({ request }) => {
        const secret = getGitHubAppWebhookSecret();
        if (!secret) {
          return Response.json(
            { error: "Webhook secret not configured" },
            { status: 503 },
          );
        }

        const rawBody = await readBoundedGitHubBody(request);
        if (rawBody === null) {
          return Response.json({ error: "payload_too_large" }, { status: 413 });
        }
        const received = await receiveInboundEvent({
          rawBody,
          signatureHeader: request.headers.get("x-hub-signature-256"),
          eventHeader: request.headers.get("x-github-event"),
          deliveryHeader: request.headers.get("x-github-delivery"),
        }, {
          adapter: createGitHubEventReceiveAdapter({ secret }),
          inboundEventRepo: appContext.inboundEventRepo,
          timeProvider: appContext.timeProvider,
        });
        if (received.outcome === "reply") return received.reply;
        if (received.outcome === "stored") {
          scheduleBackgroundTask(
            processReceivedEvent(received.id),
            appContext.logger,
          );
        }
        return { ok: true };
      },
    )
    .use(createGitHubInstallationRepoRoutes(appContext));
