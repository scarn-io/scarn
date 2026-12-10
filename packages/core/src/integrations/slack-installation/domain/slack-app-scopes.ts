/**
 * The bot scopes the install asks for, matching `infra/slack/manifest.yml`
 * (decision 6 of `docs/plans/slack-integration.md`).
 */
export const SLACK_BOT_SCOPES = [
  "app_mentions:read",
  "chat:write",
  "reactions:write",
  "users:read",
  "channels:read",
  "groups:read",
  "channels:join",
] as const;

export const SLACK_AUTHORIZE_URL = "https://slack.com/oauth/v2/authorize";

/** What the install flow and the events route need of the Slack app's configuration. */
export type SlackAppCredentials = {
  clientId: string;
  clientSecret: string;
  /** Verifies Events API requests (`X-Slack-Signature`). */
  signingSecret: string;
};
