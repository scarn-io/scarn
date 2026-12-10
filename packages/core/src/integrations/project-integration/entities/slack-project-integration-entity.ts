import {
  createUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import type { ChatConfigLayer } from "@scarn/core/conversations/chat-config/domain/chat-config";
import { CoreValidationError } from "@scarn/core/lib/errors";
import {
  createSharedProps,
  ProjectIntegrationEntityBase,
  type ProjectIntegrationEntityBaseProps,
  type ProjectIntegrationRowProps,
} from "./project-integration-entity-base";

export type SlackChannelRef = {
  channelId: string;
  /** A display cache, refreshed on read. */
  name: string;
};

export type SlackProjectIntegrationScope = {
  teamId: string;
  channels: SlackChannelRef[];
};

/**
 * The chat config a mention starts its chat with, as an override of the
 * project's chat defaults: an absent field is "Use project default".
 */
export type SlackIntegrationSettings = ChatConfigLayer;

export type SlackProjectIntegrationProps = ProjectIntegrationEntityBaseProps & {
  installationRef: string;
  scope: SlackProjectIntegrationScope;
  settings: SlackIntegrationSettings;
};

export type CreateSlackProjectIntegrationProps = {
  id?: UuidV7 | undefined;
  projectId: UuidV7;
  installationRef: string;
  scope: SlackProjectIntegrationScope;
};

/**
 * A new integration's settings: read-only git, set explicitly rather than
 * inherited, so allowing pushes for the project's chats doesn't reach Slack.
 * Every other field uses the project default.
 */
export const newSlackIntegrationSettings = (): SlackIntegrationSettings => ({
  git: { baseBranch: null, gitCredentials: "none" },
});

const copySettings = (
  settings: SlackIntegrationSettings,
): SlackIntegrationSettings => structuredClone(settings);

const normalizeChannels = (
  channels: readonly SlackChannelRef[],
): SlackChannelRef[] => {
  const seen = new Set<string>();
  return channels.map((channel) => {
    const channelId = channel.channelId.trim();
    if (!channelId) {
      throw new CoreValidationError(
        "Slack integration channels must have a channel id",
        "PROJECT_INTEGRATION_SLACK_CHANNEL_INVALID",
      );
    }
    if (seen.has(channelId)) {
      throw new CoreValidationError(
        `Duplicate channel in Slack integration scope: ${channelId}`,
        "PROJECT_INTEGRATION_SLACK_CHANNEL_DUPLICATE",
      );
    }
    seen.add(channelId);
    return { channelId, name: channel.name.trim() };
  });
};

const normalizeSlackScope = (
  scope: SlackProjectIntegrationScope,
): SlackProjectIntegrationScope => {
  const teamId = scope.teamId.trim();
  if (!teamId) {
    throw new CoreValidationError(
      "Slack integration must have a team id",
      "PROJECT_INTEGRATION_SLACK_TEAM_REQUIRED",
    );
  }
  return { teamId, channels: normalizeChannels(scope.channels) };
};

/**
 * A Slack workspace integration (ADR 0023): `@scarn` mentions in its
 * channels start chats in the project, configured by its settings.
 * `installationRef` is the workspace's `slack_installations` id, shared by
 * every project connected to that workspace.
 */
export class SlackProjectIntegration extends ProjectIntegrationEntityBase {
  public readonly kind = "slack" as const;
  public readonly category = "chat" as const;
  public readonly installationRef: string;
  public readonly scope: SlackProjectIntegrationScope;
  public readonly settings: SlackIntegrationSettings;

  private constructor(props: SlackProjectIntegrationProps) {
    const { installationRef, scope, settings, ...baseProps } = props;
    super(baseProps);
    const trimmed = installationRef.trim();
    if (!trimmed) {
      throw new CoreValidationError(
        "Slack integration installationRef is required",
        "PROJECT_INTEGRATION_INSTALLATION_REQUIRED",
      );
    }
    this.installationRef = trimmed;
    this.scope = scope;
    this.settings = settings;
  }

  static create(
    props: CreateSlackProjectIntegrationProps,
  ): SlackProjectIntegration {
    return new SlackProjectIntegration({
      ...createSharedProps({ ...props, id: props.id ?? createUuidV7() }),
      installationRef: props.installationRef,
      scope: normalizeSlackScope(props.scope),
      settings: newSlackIntegrationSettings(),
    });
  }

  static rehydrate(
    props: SlackProjectIntegrationProps,
  ): SlackProjectIntegration {
    return new SlackProjectIntegration(props);
  }

  /** The integration listening in `channels` instead of its current ones. */
  withChannels(channels: readonly SlackChannelRef[]): this {
    return new SlackProjectIntegration({
      ...this.props(),
      scope: {
        teamId: this.scope.teamId,
        channels: normalizeChannels(channels),
      },
    }) as this;
  }

  /**
   * The integration with `settings` as its chat config override. Validate
   * them first (`validateChatConfig`, inheriting the project's chat
   * defaults).
   */
  withSettings(settings: SlackIntegrationSettings, updatedAt: Date): this {
    return new SlackProjectIntegration({
      ...this.props(),
      settings: copySettings(settings),
      updatedAt,
    }) as this;
  }

  /**
   * The integration with `message` as its last error, shown on its card
   * (a mention it couldn't start, a reply Slack refused). It stays
   * `active`: mentions keep being tried.
   */
  withLastError(message: string, occurredAt: Date): this {
    return new SlackProjectIntegration({
      ...this.props(),
      lastError: message,
      updatedAt: occurredAt,
    }) as this;
  }

  /**
   * The integration stopped because its workspace's installation is gone
   * (the app was removed or its token revoked): `error`, with `message`
   * on its card, until the app is installed again.
   */
  withInstallationLost(message: string, occurredAt: Date): this {
    return new SlackProjectIntegration({
      ...this.props(),
      status: "error",
      lastError: message,
      updatedAt: occurredAt,
    }) as this;
  }

  /** The app installed again: an `error` integration is `active` again, with no error. */
  withInstallationRestored(occurredAt: Date): this {
    if (this.status !== "error") return this;
    return new SlackProjectIntegration({
      ...this.props(),
      status: "active",
      lastError: null,
      updatedAt: occurredAt,
    }) as this;
  }

  private props(): SlackProjectIntegrationProps {
    return {
      ...this.baseJSON(),
      installationRef: this.installationRef,
      scope: this.scope,
      settings: this.settings,
    };
  }

  toJSON(): ProjectIntegrationRowProps {
    return {
      ...this.baseJSON(),
      kind: this.kind,
      installationId: null,
      slackInstallationId: this.installationRef,
      externalScopeJson: {
        teamId: this.scope.teamId,
        channels: this.scope.channels.map((channel) => ({
          channelId: channel.channelId,
          name: channel.name,
        })),
      },
      settingsJson: copySettings(this.settings),
      lastSyncedAt: null,
      firstSyncHorizonDays: null,
    };
  }
}
