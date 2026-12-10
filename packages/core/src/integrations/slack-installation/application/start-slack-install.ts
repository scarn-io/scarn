import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import {
  SLACK_AUTHORIZE_URL,
  SLACK_BOT_SCOPES,
} from "../domain/slack-app-scopes";
import { signSlackInstallState } from "../domain/slack-install-state";

export type StartSlackInstallDeps = {
  userAuthz: UserAuthorizationService;
  timeProvider: TimeProvider;
  clientId: string;
  /** The key `state` is signed with. */
  stateSecret: string;
  /** This API's `/integrations/slack/callback`; sent again when exchanging the code. */
  redirectUri: string;
};

/**
 * `GET /integrations/slack/install`: checks `integrations:write` on the
 * project, then returns Slack's authorize URL with a signed `state` that
 * carries the actor, project, `returnTo` and a 10-minute expiry (decision 7
 * of `docs/plans/slack-integration.md`). `returnTo` must already be a
 * same-origin path.
 */
export const startSlackInstall = async (
  { projectId, returnTo }: { projectId: UuidV7; returnTo: string | null },
  deps: StartSlackInstallDeps,
): Promise<URL> => {
  await deps.userAuthz.requireProjectPermission({
    projectId,
    permission: "integrations:write",
  });
  const state = signSlackInstallState(
    { actorId: deps.userAuthz.actorId, projectId, returnTo },
    { secret: deps.stateSecret, now: deps.timeProvider.now() },
  );
  const url = new URL(SLACK_AUTHORIZE_URL);
  url.searchParams.set("client_id", deps.clientId);
  url.searchParams.set("scope", SLACK_BOT_SCOPES.join(","));
  url.searchParams.set("redirect_uri", deps.redirectUri);
  url.searchParams.set("state", state);
  return url;
};
