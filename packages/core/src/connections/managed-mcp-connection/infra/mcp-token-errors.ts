import { z } from "zod";
import { slackOkFalseError } from "@scarn/core/lib/slack-ok-error";
import type { ManagedOAuthRefreshResult } from "../application/oauth-provider";
import type { ManagedConnectionDiscovery } from "../contracts/managed-connection-discovery";
import type { ManagedOAuthAttemptFailureCode } from "../contracts/managed-connection-terms";

/**
 * How a token endpoint's failures are read. A standard server answers with a
 * non-200 status and an OAuth `error` (RFC 6749 §5.2). With the `slack`
 * override a 200 `{ ok: false, error }` is a failure too, classified by
 * Slack's error codes. Any server's 200 that carries an OAuth `error` and no
 * `access_token` is a failure too: GitHub answers that way, with its own
 * codes (`bad_refresh_token`, `bad_verification_code`,
 * `incorrect_client_credentials`) beside the standard ones.
 */

type TokenErrors = ManagedConnectionDiscovery["tokenErrors"];

type TokenErrorClass = "rejected" | "client_rejected" | "unknown";

const tokenErrorSchema = z.object({ error: z.string() });

/** A 200 OAuth error as GitHub sends it: an `error`, no token, no Slack `ok`. */
const isOkOAuthError = (body: string): boolean => {
  const parsed = parseJson(body);
  return (
    typeof parsed === "object" &&
    parsed !== null &&
    typeof (parsed as Record<string, unknown>)["error"] === "string" &&
    !("access_token" in parsed) &&
    !("ok" in parsed)
  );
};

const OAUTH_ERROR_CLASSES: Record<string, TokenErrorClass> = {
  invalid_grant: "rejected",
  invalid_client: "client_rejected",
  bad_refresh_token: "rejected",
  bad_verification_code: "rejected",
  incorrect_client_credentials: "client_rejected",
};

const parseJson = (body: string): unknown => {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
};

const oauthErrorClass = (body: string): TokenErrorClass => {
  const parsed = tokenErrorSchema.safeParse(parseJson(body));
  if (
    !parsed.success ||
    !Object.hasOwn(OAUTH_ERROR_CLASSES, parsed.data.error)
  ) {
    return "unknown";
  }
  return OAUTH_ERROR_CLASSES[parsed.data.error] ?? "unknown";
};

const SLACK_ERROR_CLASSES: Record<string, TokenErrorClass> = {
  invalid_refresh_token: "rejected",
  invalid_grant: "rejected",
  token_revoked: "rejected",
  invalid_client_id: "client_rejected",
  bad_client_secret: "client_rejected",
};

/** The class of a 200 response's error, or null when it is no error. */
const okErrorClass = (
  body: string,
  tokenErrors: TokenErrors,
): TokenErrorClass | null => {
  if (tokenErrors !== "slack") {
    return isOkOAuthError(body) ? oauthErrorClass(body) : null;
  }
  const error = slackOkFalseError(body);
  if (error === null) {
    return null;
  }
  return SLACK_ERROR_CLASSES[error] ?? "unknown";
};

/** A failed refresh's result, or null when the response is a success to parse. */
export const refreshFailureOf = (
  status: number,
  body: string,
  tokenErrors: TokenErrors,
): ManagedOAuthRefreshResult | null => {
  if (status >= 500) {
    return { status: "server_error" };
  }
  const errorClass =
    status === 200 ? okErrorClass(body, tokenErrors) : oauthErrorClass(body);
  return errorClass === null ? null : { status: errorClass };
};

/** A failed code exchange's failure code, or null when the response is a success to parse. */
export const exchangeFailureOf = (
  status: number,
  body: string,
  tokenErrors: TokenErrors,
): ManagedOAuthAttemptFailureCode | null => {
  if (status >= 500) {
    return "exchange_unknown";
  }
  const errorClass =
    status === 200 ? okErrorClass(body, tokenErrors) : oauthErrorClass(body);
  if (errorClass === null) {
    return null;
  }
  return errorClass === "client_rejected"
    ? "client_configuration"
    : "exchange_failed";
};
