import { Elysia, type AnyElysia } from "elysia";
import { autoHead } from "elysia/auto-head";
import type { AppContext as CoreAppContext } from "@scarn/core/lib/di";
import { initServerAnalytics } from "./analytics";
import { cors } from "./http/cors";
import { createArtifactContentGate } from "./http/routes/artifact-content";
import { apiErrorHandler } from "./http/error-handler";
import type { OpenApiPlugin } from "./http/openapi";
import { createAuthRoutes } from "./http/routes/auth";
import { createProjectRoutes } from "./http/routes/projects";
import { createProjectChatDefaultsRoutes } from "./http/routes/project-chat-defaults";
import { createProjectRunsRoutes } from "./http/routes/project-runs";
import { createStepDefinitionRoutes } from "./http/routes/step-definitions";
import { createTaskRunsRoutes } from "./http/routes/task-runs";
import { createTaskGrantRequestRoutes } from "./http/routes/task-grant-requests";
import { createTasksRoutes } from "./http/routes/tasks";
import { createWorkItemsRoutes } from "./http/routes/work-items";
import { createWorkItemCommentsRoutes } from "./http/routes/work-item-comments";
import { createWorkItemCommentDraftsRoutes } from "./http/routes/work-item-comment-drafts";
import { createWorkItemBlocksRoutes } from "./http/routes/work-item-blocks";
import { createPipelineDefinitionRoutes } from "./http/routes/pipeline-definitions";
import { createPipelineDefinitionReadRoutes } from "./http/routes/pipeline-definition-reads";
import { createAutomationRoutes } from "./http/routes/automations";
import { createBuilderRoutes } from "./http/routes/builder";
import { createSetupRoutes } from "./http/routes/setups";
import { createPipelineExecutionRoutes } from "./http/routes/pipeline-executions";
import { createPipelineExecutionCancelRoutes } from "./http/routes/pipeline-execution-cancels";
import { createPipelineExecutionStepMessageRoutes } from "./http/routes/pipeline-execution-step-messages";
import { createPipelineExecutionReadRoutes } from "./http/routes/pipeline-execution-reads";
import { createConversationRoutes } from "./http/routes/conversations";
import { createProjectArtifactsRoutes } from "./http/routes/project-artifacts";
import { createUserNotificationRoutes } from "./http/routes/user-notifications";
import { createProjectInboxRoutes } from "./http/routes/project-inbox";
import { createWorkSignalTokenRoutes } from "./http/routes/work-signal-token";
import { createTaskRunLogFeedTokenRoutes } from "./http/routes/task-run-log-feed-token";
import { createProjectIntegrationRoutes } from "./http/routes/project-integrations";
import { createIntegrationsReconcileRoutes } from "./http/routes/integrations-reconcile";
import { createAutomationSchedulesTickRoutes } from "./http/routes/automation-schedules-tick";
import { createOutboxDispatchRoutes } from "./http/routes/outbox-dispatch";
import { createGitHubIntegrationRoutes } from "./http/routes/github-integration";
import { createSlackIntegrationRoutes } from "./http/routes/slack-integration";
import { createSlackEventsRoutes } from "./http/routes/slack-events";
import { createSlackEventsSweepRoutes } from "./http/routes/slack-events-sweep";
import { createProjectSetupRoutes } from "./http/routes/projects-setup";
import { createMachineRoutes } from "./http/routes/machines";
import { createProjectInviteRoutes } from "./http/routes/project-invites";
import { createUsageRoutes } from "./http/routes/usage";
import { createExecutionsMaintenanceRoutes } from "./http/routes/executions-maintenance";
import { createDemoProjectMaintenanceRoutes } from "./http/routes/demo-project-maintenance";
import { createUsernameRoutes } from "./http/routes/username";
import { createSecretRoutes } from "./http/routes/secrets";
import { createProjectSecretRoutes } from "./http/routes/project-secrets";
import { createEnvironmentRoutes } from "./http/routes/environments";
import { createConcurrencyGroupRoutes } from "./http/routes/concurrency-groups";
import { createDefinitionBatchRoutes } from "./http/routes/definition-batch";
import { createProjectFilesRoutes } from "./http/routes/project-files";
import { createProjectFilesSearchRoutes } from "./http/routes/project-files-search";
import { createProjectStoreRoutes } from "./http/routes/project-store";
import { createTaskRunFilesRoutes } from "./http/routes/task-run-files";
import { createTaskRunStoreRoutes } from "./http/routes/task-run-store";
import { createManagedMcpOAuthRoutes } from "./http/routes/managed-mcp-oauth";
import { createManagedMcpConnectionRoutes } from "./http/routes/managed-mcp-connections";
import {
  createProjectConnectorPushRoutes,
  createProjectConnectorRoutes,
  createProjectSecretUsageRoutes,
} from "./http/routes/project-connectors";
import { createManagedKeyConnectionRoutes } from "./http/routes/managed-key-connections";
import { createManagedMcpConnectionCliRoutes } from "./http/routes/managed-mcp-connections-cli";
import { createHttpConnectionConnectRoutes } from "./http/routes/http-connection-connect";
import { createManagedMcpConnectionsMaintenanceRoutes } from "./http/routes/managed-mcp-connections-maintenance";
import { createManagedMcpRelayRoutes } from "./http/routes/managed-mcp-relay";
import { createTaskRunEnvironmentRoutes } from "./http/routes/task-run-environment";
import { createTaskRunManagedLaunchRoutes } from "./http/routes/task-run-managed-launch";
// eslint-disable-next-line no-restricted-imports -- the one seam into hosted-only code; the public mirror replaces hosted/routes.ts with a no-op
import { createHostedRoutes } from "./hosted/routes";
import {
  applyPosthogApiTiming,
  buildRouteMetadata,
} from "./http/posthog-api-timing";

export type CreateAppCoreOptions<OpenApi = OpenApiPlugin> = {
  openApi: OpenApi;
};

const createAccountAndProjectRoutes = (appContext: CoreAppContext) =>
  new Elysia()
    .use(createAuthRoutes())
    .use(createProjectRoutes(appContext))
    .use(createProjectChatDefaultsRoutes(appContext))
    .use(createStepDefinitionRoutes(appContext));

const createTaskDomainRoutes = (appContext: CoreAppContext) =>
  new Elysia()
    .use(createTasksRoutes(appContext))
    .use(createTaskRunsRoutes(appContext));

const createPipelineDomainRoutes = (appContext: CoreAppContext) =>
  new Elysia()
    .use(createPipelineDefinitionRoutes(appContext))
    .use(createPipelineDefinitionReadRoutes(appContext))
    .use(createAutomationRoutes(appContext))
    .use(createBuilderRoutes(appContext))
    .use(createSetupRoutes(appContext))
    .use(
      new Elysia()
        .use(createPipelineExecutionRoutes(appContext))
        .use(createProjectRunsRoutes(appContext))
        .use(createWorkSignalTokenRoutes(appContext))
        .use(createTaskRunLogFeedTokenRoutes(appContext)),
    )
    .use(
      new Elysia()
        .use(createPipelineExecutionCancelRoutes(appContext))
        .use(createPipelineExecutionStepMessageRoutes(appContext))
        .use(createPipelineExecutionReadRoutes(appContext))
        .use(createConversationRoutes(appContext)),
    );

const createWorkItemDomainRoutes = (appContext: CoreAppContext) =>
  new Elysia()
    .use(createWorkItemsRoutes(appContext))
    .use(createWorkItemCommentsRoutes(appContext))
    .use(createWorkItemCommentDraftsRoutes(appContext))
    .use(createWorkItemBlocksRoutes(appContext))
    .use(createTaskGrantRequestRoutes(appContext))
    .use(createProjectArtifactsRoutes(appContext));

const createNotificationAndIntegrationRoutes = (appContext: CoreAppContext) =>
  new Elysia()
    .use(createUserNotificationRoutes(appContext))
    .use(createProjectInboxRoutes(appContext))
    .use(
      new Elysia()
        .use(createProjectIntegrationRoutes(appContext))
        .use(createIntegrationsReconcileRoutes(appContext))
        .use(createAutomationSchedulesTickRoutes(appContext))
        .use(createOutboxDispatchRoutes(appContext))
        .use(createGitHubIntegrationRoutes(appContext))
        .use(createSlackIntegrationRoutes(appContext))
        .use(createSlackEventsRoutes(appContext))
        .use(createSlackEventsSweepRoutes(appContext)),
    );

const createProjectAdminRoutes = (appContext: CoreAppContext) =>
  new Elysia()
    .use(createProjectSetupRoutes(appContext))
    .use(createProjectInviteRoutes(appContext))
    .use(createUsageRoutes(appContext))
    .use(
      new Elysia()
        .use(createExecutionsMaintenanceRoutes(appContext))
        .use(createDemoProjectMaintenanceRoutes(appContext))
        .use(createUsernameRoutes(appContext))
        .use(createMachineRoutes(appContext)),
    );

const createSecretAndConnectionRoutes = (appContext: CoreAppContext) =>
  new Elysia()
    .use(createSecretRoutes(appContext))
    .use(createProjectSecretRoutes(appContext))
    .use(createEnvironmentRoutes(appContext))
    .use(createConcurrencyGroupRoutes(appContext))
    .use(createDefinitionBatchRoutes(appContext))
    .use(
      new Elysia()
        .use(createProjectStoreRoutes(appContext))
        .use(createTaskRunStoreRoutes(appContext))
        .use(createProjectFilesRoutes(appContext))
        .use(createProjectFilesSearchRoutes(appContext))
        .use(createTaskRunFilesRoutes(appContext)),
    )
    .use(createTaskRunEnvironmentRoutes(appContext))
    .use(createTaskRunManagedLaunchRoutes(appContext))
    .use(
      new Elysia()
        .use(createManagedMcpOAuthRoutes(appContext))
        .use(createManagedMcpConnectionRoutes(appContext))
        .use(createProjectConnectorRoutes(appContext))
        .use(createProjectConnectorPushRoutes(appContext))
        .use(createProjectSecretUsageRoutes(appContext))
        .use(createManagedKeyConnectionRoutes(appContext))
        .use(createManagedMcpConnectionCliRoutes(appContext))
        .use(createHttpConnectionConnectRoutes(appContext))
        .use(createManagedMcpConnectionsMaintenanceRoutes(appContext))
        .use(createManagedMcpRelayRoutes(appContext)),
    );

/**
 * Builds the `/api` Elysia app around a caller-supplied OpenAPI plugin.
 * The artifact content gate goes first: requests for the content origin are
 * answered at the root (`/s/…`, `/p/…`) before CORS or any API route runs.
 * `createApp` passes the live `@elysia/openapi` plugin; the Cloudflare Worker
 * passes documents pre-rendered at build time, so `@elysia/openapi` (and the
 * spec generation it does on first request) stays out of the Worker bundle.
 *
 * Route plugins are mounted through the domain groups above, never directly
 * on the top-level chain. Every chained `.use()` deepens Elysia's accumulated
 * route type, and too long a chain trips TS2589 ("type instantiation is
 * excessively deep") in code that consumes the app's type, such as the Eden
 * clients in `packages/core/tests`. Each group starts a fresh chain, so a new
 * route plugin only lengthens its own domain's group. Keep a group to about
 * six `.use()` calls; past that, nest another `new Elysia()` inside it.
 * Mount order sets the order of paths in the OpenAPI spec, so add a plugin
 * next to its neighbours rather than reshuffling groups.
 */
export const createAppCore = <OpenApi extends OpenApiPlugin | AnyElysia>(
  appContext: CoreAppContext,
  { openApi }: CreateAppCoreOptions<OpenApi>,
) => {
  // Must run before any request is served: the timing hooks below capture into
  // a client that is null (and therefore drops every event) until init runs.
  initServerAnalytics();

  const routeMetadataRef = { current: buildRouteMetadata([]) };
  const { app: timingApp, captureErrorTiming } = applyPosthogApiTiming(
    new Elysia({ prefix: "/api" })
      .use(createArtifactContentGate(appContext))
      .use(cors())
      .use(openApi),
    routeMetadataRef,
  );
  const app = timingApp
    .onError((context) => {
      const problem = apiErrorHandler(context, appContext.logger);
      captureErrorTiming(context, problem);
      return problem;
    })
    .use(createAccountAndProjectRoutes(appContext))
    .use(createTaskDomainRoutes(appContext))
    .use(createPipelineDomainRoutes(appContext))
    .use(createWorkItemDomainRoutes(appContext))
    .use(createNotificationAndIntegrationRoutes(appContext))
    .use(createProjectAdminRoutes(appContext))
    .use(createSecretAndConnectionRoutes(appContext))
    .use(createHostedRoutes(appContext))
    .use(autoHead());

  routeMetadataRef.current = buildRouteMetadata(app.routes);

  return app;
};
