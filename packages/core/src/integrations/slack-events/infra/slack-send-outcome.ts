import type {
  SlackApiError,
  SlackApiErrorCode,
} from "@scarn/core/integrations/slack-api/domain/slack-api-error";
import type { OutboxSendOutcome } from "@scarn/core/lib/outbox/outbox-handler";
import type { SlackMessageResult } from "../contracts/slack-message-result-stored";

type Outcome = OutboxSendOutcome<SlackMessageResult>;

/** Slack refusing the channel: the bot isn't in it, or it's gone or archived. */
export const SLACK_CHANNEL_ERROR_CODES: readonly SlackApiErrorCode[] = [
  "channel_not_found",
  "not_in_channel",
  "is_archived",
];

const SLACK_TRANSIENT_ERROR_CODES: readonly SlackApiErrorCode[] = [
  "ratelimited",
  "fatal_error",
  "internal_error",
  "service_unavailable",
  "request_timeout",
];

/** How the outbox treats a Slack Web API failure. */
export const slackSendOutcomeOf = (error: SlackApiError): Outcome => {
  const { failure } = error;
  switch (failure.kind) {
    case "rate_limited":
      return {
        kind: "retry",
        code: "slack_rate_limited",
        ...(failure.retryAfterMs === null
          ? {}
          : { retryAfterMs: failure.retryAfterMs }),
      };
    case "server_error":
      return {
        kind: "retry",
        code:
          failure.status === null
            ? "slack_network_error"
            : `slack_http_${String(failure.status)}`,
      };
    case "timeout":
      return { kind: "unknown", code: "slack_timeout" };
    case "invalid_response":
      return { kind: "unknown", code: "slack_invalid_response" };
    case "slack_error":
      return SLACK_TRANSIENT_ERROR_CODES.includes(failure.code)
        ? { kind: "retry", code: failure.code }
        : { kind: "failed", code: failure.code };
  }
};

/** The card message for a channel Slack refused a reply in. */
export const describeChannelError = (code: string, channel: string): string => {
  switch (code) {
    case "not_in_channel":
      return `Slack refused a reply in #${channel}: @scarn isn't in the channel. Invite it with /invite @scarn.`;
    case "is_archived":
      return `Slack refused a reply in #${channel}: the channel is archived.`;
    default:
      return `Slack refused a reply in #${channel}: the channel wasn't found.`;
  }
};
