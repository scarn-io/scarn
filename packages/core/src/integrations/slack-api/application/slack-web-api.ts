/**
 * The Slack Web API methods Scarn calls, with only the fields it reads. Bot
 * methods take the workspace's bot token as an argument; the caller reads it
 * from the installation at send time. Every method rejects with a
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

export type SlackPostMessageInput = {
  channel: string;
  text: string;
  threadTs?: string;
  blocks?: readonly unknown[];
  unfurlLinks?: boolean;
  unfurlMedia?: boolean;
};

export type SlackPostedMessage = { channel: string; ts: string };

export type SlackPostEphemeralInput = {
  channel: string;
  user: string;
  text: string;
  threadTs?: string;
  blocks?: readonly unknown[];
};

export type SlackReactionInput = {
  channel: string;
  timestamp: string;
  name: string;
};

export type SlackChannel = {
  id: string;
  name: string;
  isPrivate: boolean;
  isMember: boolean;
  isArchived: boolean;
};

export type SlackListConversationsInput = {
  cursor?: string;
  limit?: number;
  types?: readonly ("public_channel" | "private_channel")[];
  excludeArchived?: boolean;
};

export type SlackConversationPage = {
  channels: SlackChannel[];
  nextCursor: string | null;
};

export type SlackUser = {
  id: string;
  displayName: string | null;
  realName: string | null;
  isBot: boolean;
  deleted: boolean;
};

export type SlackAppsUninstallInput = {
  clientId: string;
  clientSecret: string;
};

export type SlackWebApi = {
  oauthV2Access(input: SlackOAuthAccessInput): Promise<SlackOAuthAccess>;
  authTest(token: string): Promise<SlackAuthTest>;
  postMessage(
    token: string,
    input: SlackPostMessageInput,
  ): Promise<SlackPostedMessage>;
  postEphemeral(
    token: string,
    input: SlackPostEphemeralInput,
  ): Promise<{ messageTs: string }>;
  addReaction(token: string, input: SlackReactionInput): Promise<void>;
  listConversations(
    token: string,
    input?: SlackListConversationsInput,
  ): Promise<SlackConversationPage>;
  conversationInfo(token: string, channel: string): Promise<SlackChannel>;
  joinConversation(token: string, channel: string): Promise<SlackChannel>;
  userInfo(token: string, user: string): Promise<SlackUser>;
  /** Removes the app from the token's workspace (`apps.uninstall`). */
  appsUninstall(token: string, input: SlackAppsUninstallInput): Promise<void>;
};
