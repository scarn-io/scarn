import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { Logger } from "@scarn/observability/logging";
import type { ProjectIntegrationRepo } from "@scarn/core/integrations/project-integration/application/project-integration-repo";
import type { SlackProjectIntegration } from "@scarn/core/integrations/project-integration/domain/project-integration-entity";
import type { SlackWebApi } from "@scarn/core/integrations/slack-api/application/slack-web-api";
import type { SlackAppCredentials } from "../domain/slack-app-scopes";
import type { SlackBotTokenReader } from "./slack-bot-token-reader";
import type { SlackInstallationRepo } from "./slack-installation-repo";

/**
 * What Slack said to `apps.uninstall`: `confirmed` when it removed the app,
 * `unconfirmed` when the call failed or couldn't be made (no readable
 * token, Slack not configured). Null when the workspace's installation is
 * kept because another project still uses it.
 */
export type SlackUninstallOutcome = "confirmed" | "unconfirmed" | null;

export type DeleteSlackIntegrationDeps = {
  projectIntegrationRepo: Pick<
    ProjectIntegrationRepo,
    "delete" | "listSlackByInstallation"
  >;
  slackInstallationRepo: Pick<
    SlackInstallationRepo,
    "findByTeamIdForUpdate" | "delete"
  >;
  slackBotTokens: SlackBotTokenReader;
  slackWebApi: Pick<SlackWebApi, "appsUninstall">;
  /** Null when the Slack app isn't configured; the uninstall is then unconfirmed. */
  slackApp: SlackAppCredentials | null;
  transaction: <T>(run: (tx: DbExecutor) => Promise<T>) => Promise<T>;
  logger: Logger;
};

export type DeleteSlackIntegrationResult = {
  deleted: number;
  uninstall: SlackUninstallOutcome;
};

/**
 * Removes a project's Slack integration and its channel mappings (Phase 9
 * of `docs/plans/slack-integration.md`). When no project still uses the
 * workspace's installation, the installation is deleted in the same
 * transaction and, after commit, `apps.uninstall` is called once with the
 * bot token, held in memory only (best effort, as in ADR 0013 decision 5:
 * the outcome is reported, never retried). Pending `slack.message`s for the
 * installation are cancelled by their handler.
 */
export const deleteSlackIntegration = async (
  integration: SlackProjectIntegration,
  deps: DeleteSlackIntegrationDeps,
): Promise<DeleteSlackIntegrationResult> => {
  const { deleted, removed } = await deps.transaction(async (tx) => {
    const installation = await deps.slackInstallationRepo.findByTeamIdForUpdate(
      integration.scope.teamId,
      tx,
    );
    const deleted = await deps.projectIntegrationRepo.delete(
      integration.id,
      integration.projectId,
      tx,
    );
    if (
      deleted === 0 ||
      !installation ||
      installation.id !== integration.installationRef
    ) {
      return { deleted, removed: null };
    }
    const remaining = await deps.projectIntegrationRepo.listSlackByInstallation(
      installation.id,
      tx,
    );
    if (remaining.length > 0) {
      return { deleted, removed: null };
    }
    let token: string | null = null;
    if (installation.isActive) {
      try {
        token = deps.slackBotTokens.read(installation);
      } catch (error) {
        deps.logger.warn(
          { err: error, slackInstallationId: installation.id },
          "Slack bot token unreadable; skipping apps.uninstall",
        );
      }
    }
    await deps.slackInstallationRepo.delete(installation.id, tx);
    return {
      deleted,
      removed: {
        installationId: installation.id,
        teamId: installation.teamId,
        token,
      },
    };
  });

  if (!removed) return { deleted, uninstall: null };
  if (removed.token === null || deps.slackApp === null) {
    return { deleted, uninstall: "unconfirmed" };
  }
  try {
    await deps.slackWebApi.appsUninstall(removed.token, {
      clientId: deps.slackApp.clientId,
      clientSecret: deps.slackApp.clientSecret,
    });
  } catch (error) {
    deps.logger.warn(
      {
        err: error,
        slackInstallationId: removed.installationId,
        teamId: removed.teamId,
      },
      "Slack apps.uninstall failed",
    );
    return { deleted, uninstall: "unconfirmed" };
  }
  return { deleted, uninstall: "confirmed" };
};
