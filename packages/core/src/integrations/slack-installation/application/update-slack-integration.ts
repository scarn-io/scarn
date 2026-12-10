import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  CoreValidationError,
  ResourceNotFoundError,
} from "@scarn/core/lib/errors";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { AnalyticsPort } from "@scarn/core/lib/analytics/analytics-port";
import { AnalyticsEvents } from "@scarn/observability/analytics/events";
import { syncChatConcurrencyGroup } from "@scarn/core/conversations/chat-config/application/save-project-chat-defaults";
import {
  validateChatConfig,
  type ValidateChatConfigDeps,
} from "@scarn/core/conversations/chat-config/application/validate-chat-config";
import { integrationChatConfigSource } from "@scarn/core/conversations/chat-config/domain/chat-concurrency";
import type { ConcurrencyGroupRepo } from "@scarn/core/pipeline-definitions/concurrency-group/application/concurrency-group-repo";
import type { ProjectRepo } from "@scarn/core/projects/project/application/project-repo";
import type { ProjectIntegrationRepo } from "@scarn/core/integrations/project-integration/application/project-integration-repo";
import type {
  SlackChannelJoin,
  UpdateSlackIntegrationInput,
  UpdateSlackIntegrationResult,
} from "@scarn/core/integrations/project-integration/contracts/slack-integration-contracts";
import type {
  SlackChannelRef,
  SlackIntegrationSettings,
  SlackProjectIntegration,
} from "@scarn/core/integrations/project-integration/domain/project-integration-entity";
import { SlackChannelAlreadyMappedError } from "@scarn/core/integrations/project-integration/domain/slack-channel-already-mapped-error";
import type { SlackWebApi } from "@scarn/core/integrations/slack-api/application/slack-web-api";
import type { SlackThreadRepo } from "@scarn/core/integrations/slack-events/application/slack-thread-repo";
import { SlackApiError } from "@scarn/core/integrations/slack-api/domain/slack-api-error";
import type { SlackBotTokenReader } from "./slack-bot-token-reader";
import type { SlackInstallationRepo } from "./slack-installation-repo";
import {
  readSlackChannelStates,
  type SlackChannelState,
} from "./slack-channel-states";
import {
  loadActiveSlackInstallation,
  loadProjectSlackIntegration,
} from "./slack-integration-access";
import { toSlackIntegrationDetail } from "./get-slack-integration";

export type UpdateSlackIntegrationDeps = ValidateChatConfigDeps & {
  userAuthz: UserAuthorizationService;
  timeProvider: TimeProvider;
  projectRepo: Pick<ProjectRepo, "load">;
  projectIntegrationRepo: ProjectIntegrationRepo;
  slackInstallationRepo: SlackInstallationRepo;
  slackThreadRepo: Pick<SlackThreadRepo, "listIntegrationIdsWithThreads">;
  slackBotTokens: SlackBotTokenReader;
  slackWebApi: Pick<SlackWebApi, "conversationInfo" | "joinConversation">;
  concurrencyGroupRepo: Pick<
    ConcurrencyGroupRepo,
    "findByName" | "findNamedForShare" | "upsert" | "softDelete"
  >;
  analytics: AnalyticsPort;
  transaction: <T>(run: (tx: DbExecutor) => Promise<T>) => Promise<T>;
};

type ChannelChoice = NonNullable<
  UpdateSlackIntegrationInput["channels"]
>[number];

export type PreparedSlackChannels = {
  channels: SlackChannelRef[];
  states: Map<string, SlackChannelState>;
  joins: SlackChannelJoin[];
};

const assertNotMappedElsewhere = async (
  integration: SlackProjectIntegration,
  channelIds: readonly string[],
  deps: UpdateSlackIntegrationDeps,
): Promise<void> => {
  const mappings = await deps.projectIntegrationRepo.listSlackChannelMappings(
    integration.scope.teamId,
    channelIds,
  );
  const conflict = mappings.find(
    (mapping) => mapping.integrationId !== integration.id,
  );
  if (!conflict) return;
  const other = await deps.projectRepo.load(conflict.projectId);
  const visible =
    other && other.getMembership(deps.userAuthz.actorId) !== null
      ? { id: other.id, name: other.name }
      : null;
  throw new SlackChannelAlreadyMappedError({
    channelId: conflict.channelId,
    project: visible,
  });
};

const joinFailureReason = (error: SlackApiError): string =>
  error.code ?? error.failure.kind;

const join = async (
  token: string,
  channelId: string,
  slackWebApi: Pick<SlackWebApi, "joinConversation">,
): Promise<SlackChannelJoin> => {
  try {
    await slackWebApi.joinConversation(token, channelId);
    return { channelId, joined: true, reason: null };
  } catch (error) {
    if (error instanceof SlackApiError) {
      return { channelId, joined: false, reason: joinFailureReason(error) };
    }
    throw error;
  }
};

/**
 * The channel half of `PATCH .../slack` (decisions 8 and 9 of
 * `docs/plans/slack-integration.md`): refuses a channel another project
 * already listens in, joins the ones asked for (a failed join is reported
 * per channel with Slack's reason, not as an error), then asks Slack about
 * each channel (`conversations.info`) for its name and whether the bot is
 * in it. A channel Slack can't find is a 422. Calls Slack, so runs outside
 * the transaction that saves.
 */
export const updateSlackIntegrationChannels = async (
  integration: SlackProjectIntegration,
  choices: readonly ChannelChoice[],
  deps: UpdateSlackIntegrationDeps,
): Promise<PreparedSlackChannels> => {
  const channelIds = [...new Set(choices.map((choice) => choice.channelId))];
  if (channelIds.length !== choices.length) {
    throw new CoreValidationError(
      "Each Slack channel may be chosen once",
      "PROJECT_INTEGRATION_SLACK_CHANNEL_DUPLICATE",
    );
  }
  await assertNotMappedElsewhere(integration, channelIds, deps);
  const installation = await loadActiveSlackInstallation(
    integration,
    deps.slackInstallationRepo,
  );
  const token = deps.slackBotTokens.read(installation);
  const joins = await Promise.all(
    choices
      .filter((choice) => choice.join === true)
      .map((choice) => join(token, choice.channelId, deps.slackWebApi)),
  );
  const states = await readSlackChannelStates(
    token,
    channelIds,
    deps.slackWebApi,
  );
  const missing = channelIds.filter((channelId) => !states.has(channelId));
  if (missing.length > 0) {
    throw new CoreValidationError(
      `Slack can't find channel ${missing.join(", ")}, or Scarn can't see it`,
      "SLACK_CHANNEL_NOT_FOUND",
      { channelIds: missing },
    );
  }
  return {
    channels: channelIds.map((channelId) => ({
      channelId,
      name: states.get(channelId)?.name ?? channelId,
    })),
    states,
    joins,
  };
};

/**
 * The settings half of `PATCH .../slack`, in `tx`: checks the override
 * against the project's chat defaults (`validateChatConfig`; a 422 stores
 * nothing), share-locking a named group it joins so a delete waits and then
 * sees the reference, and syncs the integration's own concurrency limit to
 * its `chat` group (`integration:<id>`).
 */
export const updateSlackIntegrationSettings = async (
  integration: SlackProjectIntegration,
  settings: SlackIntegrationSettings,
  deps: UpdateSlackIntegrationDeps,
  tx: DbExecutor,
): Promise<SlackProjectIntegration> => {
  const project = await deps.projectRepo.load(integration.projectId, tx);
  if (!project) {
    throw new ResourceNotFoundError("Project", integration.projectId);
  }
  const group = settings.concurrency?.group ?? null;
  if (group !== null) {
    await deps.concurrencyGroupRepo.findNamedForShare(
      { projectId: integration.projectId, names: [group] },
      tx,
    );
  }
  await validateChatConfig(
    {
      projectId: integration.projectId,
      config: settings,
      inherited: project.chatDefaults,
    },
    deps,
    tx,
  );
  const now = deps.timeProvider.now();
  await syncChatConcurrencyGroup(
    {
      projectId: integration.projectId,
      source: integrationChatConfigSource(integration.id),
    },
    settings,
    now,
    deps.concurrencyGroupRepo,
    tx,
  );
  return integration.withSettings(settings, now);
};

const captureChannelsUpdated = (
  before: SlackProjectIntegration,
  prepared: PreparedSlackChannels,
  deps: Pick<UpdateSlackIntegrationDeps, "analytics" | "userAuthz">,
): void => {
  const previous = new Set(
    before.scope.channels.map((channel) => channel.channelId),
  );
  const next = new Set(prepared.channels.map((channel) => channel.channelId));
  const added = [...next].filter((id) => !previous.has(id)).length;
  const removed = [...previous].filter((id) => !next.has(id)).length;
  if (added === 0 && removed === 0 && prepared.joins.length === 0) return;
  deps.analytics.capture(
    deps.userAuthz.actorId,
    AnalyticsEvents.SlackChannelsUpdated,
    {
      project_id: before.projectId,
      integration_id: before.id,
      channel_count: next.size,
      added,
      removed,
      joins_requested: prepared.joins.length,
      joins_failed: prepared.joins.filter((entry) => !entry.joined).length,
    },
  );
};

/**
 * `PATCH /projects/:projectId/integrations/:integrationId/slack`: replaces
 * the integration's channels, its settings or both. Requires
 * `integrations:write`. Settings apply to new threads only.
 */
export const updateSlackIntegration = async (
  {
    projectId,
    integrationId,
    body,
  }: {
    projectId: UuidV7;
    integrationId: UuidV7;
    body: UpdateSlackIntegrationInput;
  },
  deps: UpdateSlackIntegrationDeps,
): Promise<UpdateSlackIntegrationResult> => {
  await deps.userAuthz.requireProjectPermission({
    projectId,
    permission: "integrations:write",
  });
  const loaded = await loadProjectSlackIntegration(
    { projectId, integrationId },
    deps.projectIntegrationRepo,
  );
  const prepared = body.channels
    ? await updateSlackIntegrationChannels(loaded, body.channels, deps)
    : null;
  const saved = await deps.transaction(async (tx) => {
    let integration = await loadProjectSlackIntegration(
      { projectId, integrationId },
      deps.projectIntegrationRepo,
      tx,
    );
    if (prepared) {
      integration = integration.withChannels(prepared.channels);
    }
    if (body.settings !== undefined) {
      integration = await updateSlackIntegrationSettings(
        integration,
        body.settings,
        deps,
        tx,
      );
    }
    return await deps.projectIntegrationRepo.save(integration, tx);
  });
  if (prepared) {
    captureChannelsUpdated(loaded, prepared, deps);
  }
  const detail = await toSlackIntegrationDetail(
    saved as SlackProjectIntegration,
    { channelStates: prepared?.states ?? null },
    deps,
  );
  return { ...detail, joins: prepared?.joins ?? [] };
};
