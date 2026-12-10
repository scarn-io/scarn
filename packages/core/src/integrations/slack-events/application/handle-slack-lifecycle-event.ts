import type { DbTransaction } from "@scarn/core/lib/db/db-executor";
import type { SlackInstallationRepo } from "@scarn/core/integrations/slack-installation/application/slack-installation-repo";
import {
  revokeSlackInstallation,
  type RevokeSlackInstallationDeps,
} from "@scarn/core/integrations/slack-installation/application/revoke-slack-installation";
import {
  ignored,
  type SlackEventOutcome,
  type SlackInboundEvent,
} from "../domain/slack-inbound-event";

export type HandleSlackLifecycleEventDeps = RevokeSlackInstallationDeps & {
  slackInstallationRepo: Pick<
    SlackInstallationRepo,
    "findByTeamIdForUpdate" | "save"
  >;
};

/**
 * `app_uninstalled`, or `tokens_revoked` listing the installation's bot
 * user: revokes the workspace's installation (`revokeSlackInstallation`).
 * Recorded as `ignored` with the reason: `installation_removed` or
 * `tokens_revoked` when it acted; `installation_unknown`,
 * `already_revoked` or `bot_token_not_listed` when there was nothing to do.
 */
export const handleSlackLifecycleEvent = async (
  event: SlackInboundEvent,
  occurredAt: Date,
  deps: HandleSlackLifecycleEventDeps,
  tx: DbTransaction,
): Promise<SlackEventOutcome> => {
  const installation = await deps.slackInstallationRepo.findByTeamIdForUpdate(
    event.teamId,
    tx,
  );
  if (!installation) return ignored("installation_unknown");
  if (
    event.type === "tokens_revoked" &&
    !(event.payload.revokedBotUserIds ?? []).includes(installation.botUserId)
  ) {
    return ignored("bot_token_not_listed");
  }
  const revoked = await revokeSlackInstallation(
    installation,
    occurredAt,
    deps,
    tx,
  );
  if (!revoked) return ignored("already_revoked");
  return ignored(
    event.type === "app_uninstalled"
      ? "installation_removed"
      : "tokens_revoked",
  );
};
