/**
 * The Slack Web API methods Scarn calls, with only the fields it reads: the
 * install and lifecycle calls. Nothing sends messages with the bot token
 * (ADR 0042). Every method rejects with a
 * `SlackApiError` (`../domain/slack-api-error`).
 */

export type SlackOAuthAccessInput = {
  clientId: string;
  clientSecret: string;
  code: string;
  redirectUri: string;
};

export type SlackOAuthAccess = {
  accessToken: string;
  tokenType: string;
  scope: string;
  botUserId: string;
  appId: string;
  teamId: string;
  teamName: string | null;
  enterpriseId: string | null;
  isEnterpriseInstall: boolean;
  authedUserId: string | null;
};

export type SlackAuthTest = {
  teamId: string;
  team: string | null;
  userId: string;
  botId: string | null;
  url: string | null;
};

export type SlackAppsUninstallInput = {
  clientId: string;
  clientSecret: string;
};

export type SlackWebApi = {
  oauthV2Access(input: SlackOAuthAccessInput): Promise<SlackOAuthAccess>;
  authTest(token: string): Promise<SlackAuthTest>;
  /** Removes the app from the token's workspace (`apps.uninstall`). */
  appsUninstall(token: string, input: SlackAppsUninstallInput): Promise<void>;
};
