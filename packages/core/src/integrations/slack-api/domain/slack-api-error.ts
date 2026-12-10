/**
 * Why a Slack Web API call failed. `slack_error` is Slack's own HTTP 200
 * `{ ok: false, error }`, with `code` from a closed list (anything else is
 * `unknown` and keeps Slack's string in `rawError`). The other kinds are about
 * the transport: a 429 (`rate_limited`, with Slack's `Retry-After`), a 5xx or
 * network failure (`server_error`), no answer in time (`timeout`), or a 200
 * body the client could not read (`invalid_response`).
 *
 * `maybeDelivered` is true when Slack may have acted on the request even
 * though the call failed (a timeout, a 5xx or a dropped connection): a sender
 * treats a write's outcome as unknown then.
 *
 * Messages carry the method and code only, never a token or a message body.
 */

export const SLACK_API_ERROR_CODES = [
  "invalid_auth",
  "not_authed",
  "account_inactive",
  "token_revoked",
  "token_expired",
  "no_permission",
  "missing_scope",
  "not_allowed_token_type",
  "team_access_not_granted",
  "ekm_access_denied",
  "not_in_channel",
  "channel_not_found",
  "is_archived",
  "method_not_supported_for_channel_type",
  "restricted_action",
  "already_reacted",
  "too_many_reactions",
  "invalid_name",
  "message_not_found",
  "msg_too_long",
  "no_text",
  "invalid_blocks",
  "user_not_found",
  "user_not_in_channel",
  "invalid_cursor",
  "ratelimited",
  "invalid_code",
  "code_already_used",
  "code_expired",
  "invalid_client_id",
  "bad_client_secret",
  "bad_redirect_uri",
  "invalid_grant_type",
  "fatal_error",
  "internal_error",
  "service_unavailable",
  "request_timeout",
] as const;

export type SlackApiKnownErrorCode = (typeof SLACK_API_ERROR_CODES)[number];

export type SlackApiErrorCode = SlackApiKnownErrorCode | "unknown";

/** The codes that mean the bot token no longer works for the workspace. */
export const SLACK_AUTH_LOST_CODES: readonly SlackApiKnownErrorCode[] = [
  "invalid_auth",
  "not_authed",
  "account_inactive",
  "token_revoked",
  "token_expired",
];

export type SlackApiFailure =
  | { kind: "slack_error"; code: SlackApiErrorCode; rawError: string }
  | { kind: "rate_limited"; retryAfterMs: number | null }
  | { kind: "server_error"; status: number | null; maybeDelivered: boolean }
  | { kind: "timeout"; maybeDelivered: true }
  | { kind: "invalid_response" };

const KNOWN_CODES: ReadonlySet<string> = new Set(SLACK_API_ERROR_CODES);

/** Slack's `error` string as a closed code: `unknown` when it is not in the list. */
export const slackApiErrorCodeOf = (error: string): SlackApiErrorCode =>
  KNOWN_CODES.has(error) ? (error as SlackApiKnownErrorCode) : "unknown";

const describe = (failure: SlackApiFailure): string => {
  switch (failure.kind) {
    case "slack_error":
      return failure.code === "unknown"
        ? `unknown error ${JSON.stringify(failure.rawError)}`
        : failure.code;
    case "rate_limited":
      return "rate limited";
    case "server_error":
      return failure.status === null
        ? "network error"
        : `HTTP ${String(failure.status)}`;
    case "timeout":
      return "timed out";
    case "invalid_response":
      return "unreadable response";
  }
};

export class SlackApiError extends Error {
  public readonly method: string;
  public readonly failure: SlackApiFailure;

  public constructor(method: string, failure: SlackApiFailure) {
    super(`Slack ${method} failed: ${describe(failure)}`);
    this.name = "SlackApiError";
    this.method = method;
    this.failure = failure;
  }

  /** The closed error code for a `slack_error`, else null. */
  public get code(): SlackApiErrorCode | null {
    return this.failure.kind === "slack_error" ? this.failure.code : null;
  }

  /** Milliseconds Slack asked to wait on a 429, else null. */
  public get retryAfterMs(): number | null {
    return this.failure.kind === "rate_limited"
      ? this.failure.retryAfterMs
      : null;
  }

  /** True when Slack rejected the bot token (re-install needed). */
  public get isAuthLost(): boolean {
    const { code } = this;
    return (
      code !== null &&
      code !== "unknown" &&
      SLACK_AUTH_LOST_CODES.includes(code)
    );
  }
}
