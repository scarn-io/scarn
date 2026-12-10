import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { ProjectIntegrationRepo } from "@scarn/core/integrations/project-integration/application/project-integration-repo";
import type { SlackInstallationEntity } from "../domain/slack-installation-entity";
import type { SlackInstallationRepo } from "./slack-installation-repo";

export const SLACK_INSTALLATION_REMOVED_MESSAGE =
  "Scarn was removed from the Slack workspace. Add it to Slack again to reconnect.";

export type RevokeSlackInstallationDeps = {
  slackInstallationRepo: Pick<SlackInstallationRepo, "save">;
  projectIntegrationRepo: Pick<
    ProjectIntegrationRepo,
    "listSlackByInstallation" | "save"
  >;
};

/**
 * The app removed from a workspace, or its bot token revoked (Phase 9 of
 * `docs/plans/slack-integration.md`): deletes the token ciphertext and sets
 * every linked Slack integration to `error`. Pending `slack.message`s are
 * cancelled by their handler when next sent. Does nothing to an
 * installation that is already revoked; returns whether it revoked it.
 * Run it in the caller's transaction.
 */
export const revokeSlackInstallation = async (
  installation: SlackInstallationEntity,
  occurredAt: Date,
  deps: RevokeSlackInstallationDeps,
  tx: DbExecutor,
): Promise<boolean> => {
  if (!installation.isActive) return false;
  await deps.slackInstallationRepo.save(installation.revoke(), tx);
  const linked = await deps.projectIntegrationRepo.listSlackByInstallation(
    installation.id,
    tx,
  );
  for (const integration of linked) {
    await deps.projectIntegrationRepo.save(
      integration.withInstallationLost(
        SLACK_INSTALLATION_REMOVED_MESSAGE,
        occurredAt,
      ),
      tx,
    );
  }
  return true;
};
