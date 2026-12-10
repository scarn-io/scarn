import type { SlackInstallationEntity } from "@scarn/core/integrations/slack-installation/domain/slack-installation-entity";

/**
 * Names of a workspace's people and channels, as a mention's request and
 * its author show them (decision 11). A lookup that fails resolves to null,
 * so the caller falls back to the raw id instead of failing the mention.
 */
export type SlackDirectory = {
  userDisplayName(
    installation: SlackInstallationEntity,
    userId: string,
  ): Promise<string | null>;
  channelName(
    installation: SlackInstallationEntity,
    channelId: string,
  ): Promise<string | null>;
  /** Forgets every cached name; tests call it between cases. */
  clear(): void;
};
