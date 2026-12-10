import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { isUniqueViolation } from "@scarn/core/lib/db/unique-violation";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { ProjectIntegrationRepo } from "@scarn/core/integrations/project-integration/application/project-integration-repo";
import { SlackProjectIntegration } from "@scarn/core/integrations/project-integration/domain/project-integration-entity";
import type {
  SlackOAuthAccess,
  SlackWebApi,
} from "@scarn/core/integrations/slack-api/application/slack-web-api";
import { SlackApiError } from "@scarn/core/integrations/slack-api/domain/slack-api-error";
import {
  SLACK_INSTALL_STATE_TTL_MS,
  SlackInstallStateError,
  verifySlackInstallState,
  type SlackInstallStateClaims,
} from "../domain/slack-install-state";
import {
  SlackInstallationEntity,
  type SlackInstallationGrant,
} from "../domain/slack-installation-entity";
import type { SlackBotTokenSealer } from "./slack-bot-token-reader";
import type {
  SlackInstallationRepo,
  SlackInstallStateNonceStore,
} from "./slack-installation-repo";

export type CompleteSlackInstallDeps = {
  createUserAuthz: (actorId: UuidV7) => UserAuthorizationService;
  timeProvider: TimeProvider;
  slackWebApi: Pick<SlackWebApi, "oauthV2Access">;
  slackInstallationRepo: SlackInstallationRepo;
  slackInstallStateNonces: SlackInstallStateNonceStore;
  slackBotTokens: SlackBotTokenSealer;
  projectIntegrationRepo: ProjectIntegrationRepo;
  transaction: <T>(run: (tx: DbExecutor) => Promise<T>) => Promise<T>;
  clientId: string;
  clientSecret: string;
  stateSecret: string;
  redirectUri: string;
};

export type CompleteSlackInstallInput = {
  /** The signed-in person finishing the install; must be who started it. */
  sessionUserId: UuidV7;
  state: string | null;
  code: string | null;
  /** Slack's `error` parameter, e.g. `access_denied` when the person cancelled. */
  error: string | null;
};

export type SlackInstallRejection =
  | SlackInstallStateError["reason"]
  | "missing_params"
  | "actor_mismatch"
  | "replayed"
  | "enterprise_install_unsupported"
  | "exchange_failed"
  | "slack_error";

/** Where the callback sends the person and what it tells them. */
export type CompleteSlackInstallOutcome =
  | {
      outcome: "connected";
      projectId: UuidV7;
      returnTo: string | null;
      integrationId: UuidV7;
      newInstallation: boolean;
      /** False when the project already had a Slack integration for this workspace. */
      newIntegration: boolean;
    }
  | { outcome: "cancelled"; projectId: UuidV7; returnTo: string | null }
  | {
      outcome: "rejected";
      reason: SlackInstallRejection;
      /** Null when the state couldn't be trusted, so there's nowhere specific to return to. */
      target: { projectId: UuidV7; returnTo: string | null } | null;
    };

const rejected = (
  reason: SlackInstallRejection,
  claims: SlackInstallStateClaims | null = null,
): CompleteSlackInstallOutcome => ({
  outcome: "rejected",
  reason,
  target: claims
    ? { projectId: parseUuidV7(claims.projectId), returnTo: claims.returnTo }
    : null,
});

const grantOf = (access: SlackOAuthAccess): SlackInstallationGrant => ({
  teamId: access.teamId,
  teamName: access.teamName,
  botUserId: access.botUserId,
  appId: access.appId,
  scopes: access.scope
    .split(",")
    .map((scope) => scope.trim())
    .filter(Boolean),
});

const upsertInstallation = async (
  access: SlackOAuthAccess,
  installedByUserId: UuidV7,
  deps: CompleteSlackInstallDeps,
  tx: DbExecutor,
): Promise<{ installation: SlackInstallationEntity; created: boolean }> => {
  const grant = grantOf(access);
  const seal = (target: Parameters<SlackBotTokenSealer["seal"]>[1]) =>
    deps.slackBotTokens.seal(access.accessToken, target);
  const existing = await deps.slackInstallationRepo.findByTeamIdForUpdate(
    grant.teamId,
    tx,
  );
  if (existing) {
    return {
      installation: await deps.slackInstallationRepo.save(
        existing.reinstall({ grant, seal, installedByUserId }),
        tx,
      ),
      created: false,
    };
  }
  return {
    installation: await deps.slackInstallationRepo.create(
      SlackInstallationEntity.install({ grant, seal, installedByUserId }),
      tx,
    ),
    created: true,
  };
};

/** Every integration the installation's removal set to `error` is `active` again. */
const restoreIntegrations = async (
  installation: SlackInstallationEntity,
  deps: CompleteSlackInstallDeps,
  tx: DbExecutor,
): Promise<void> => {
  const now = deps.timeProvider.now();
  const linked = await deps.projectIntegrationRepo.listSlackByInstallation(
    installation.id,
    tx,
  );
  for (const integration of linked) {
    if (integration.status !== "error") continue;
    await deps.projectIntegrationRepo.save(
      integration.withInstallationRestored(now),
      tx,
    );
  }
};

const connectProject = async (
  projectId: UuidV7,
  installation: SlackInstallationEntity,
  deps: CompleteSlackInstallDeps,
  tx: DbExecutor,
): Promise<{ integrationId: UuidV7; created: boolean }> => {
  const linked = await deps.projectIntegrationRepo.listSlackByInstallation(
    installation.id,
    tx,
  );
  const existing = linked.find(
    (integration) => integration.projectId === projectId,
  );
  if (existing) {
    return { integrationId: existing.id, created: false };
  }
  const created = await deps.projectIntegrationRepo.create(
    SlackProjectIntegration.create({
      projectId,
      installationRef: installation.id,
      scope: { teamId: installation.teamId, channels: [] },
    }),
    tx,
  );
  return { integrationId: created.id, created: true };
};

const verify = (
  state: string,
  deps: CompleteSlackInstallDeps,
): SlackInstallStateClaims | SlackInstallStateError => {
  try {
    return verifySlackInstallState(state, {
      secret: deps.stateSecret,
      now: deps.timeProvider.now(),
    });
  } catch (error) {
    if (error instanceof SlackInstallStateError) return error;
    throw error;
  }
};

/**
 * `GET /integrations/slack/callback` (decision 7 of
 * `docs/plans/slack-integration.md`): checks `state` (signature, expiry,
 * the same person, single use) before anything else; a cancel
 * (`error=access_denied`) stores nothing. Then re-checks
 * `integrations:write`, exchanges the code with `oauth.v2.access`, upserts
 * the workspace's installation by `team_id` (a second install reinstalls,
 * replacing the token and setting the integrations a removal stopped back
 * to `active`) and connects the project with no channels, reusing
 * its integration when it has one for this installation.
 */
export const completeSlackInstall = async (
  input: CompleteSlackInstallInput,
  deps: CompleteSlackInstallDeps,
): Promise<CompleteSlackInstallOutcome> => {
  if (!input.state) {
    return rejected("missing_params");
  }
  const claims = verify(input.state, deps);
  if (claims instanceof SlackInstallStateError) {
    return rejected(claims.reason);
  }
  if (claims.actorId !== input.sessionUserId) {
    return rejected("actor_mismatch");
  }
  const projectId = parseUuidV7(claims.projectId);
  if (input.error !== null) {
    return input.error === "access_denied"
      ? { outcome: "cancelled", projectId, returnTo: claims.returnTo }
      : rejected("slack_error", claims);
  }
  if (!input.code) {
    return rejected("missing_params", claims);
  }
  const fresh = await deps.slackInstallStateNonces.consume(
    claims.nonce,
    new Date(claims.exp + SLACK_INSTALL_STATE_TTL_MS),
  );
  if (!fresh) {
    return rejected("replayed", claims);
  }
  await deps
    .createUserAuthz(input.sessionUserId)
    .requireProjectPermission({ projectId, permission: "integrations:write" });

  let access: SlackOAuthAccess;
  try {
    access = await deps.slackWebApi.oauthV2Access({
      clientId: deps.clientId,
      clientSecret: deps.clientSecret,
      code: input.code,
      redirectUri: deps.redirectUri,
    });
  } catch (error) {
    if (error instanceof SlackApiError) {
      return rejected("exchange_failed", claims);
    }
    throw error;
  }
  if (access.isEnterpriseInstall) {
    return rejected("enterprise_install_unsupported", claims);
  }

  const run = async () =>
    await deps.transaction(async (tx) => {
      const { installation, created } = await upsertInstallation(
        access,
        input.sessionUserId,
        deps,
        tx,
      );
      if (!created) {
        await restoreIntegrations(installation, deps, tx);
      }
      const connected = await connectProject(projectId, installation, deps, tx);
      return { installation, created, connected };
    });
  let result: Awaited<ReturnType<typeof run>>;
  try {
    result = await run();
  } catch (error) {
    if (!isUniqueViolation(error as Error)) throw error;
    result = await run();
  }
  return {
    outcome: "connected",
    projectId,
    returnTo: claims.returnTo,
    integrationId: result.connected.integrationId,
    newInstallation: result.created,
    newIntegration: result.connected.created,
  };
};
