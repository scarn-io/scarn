import { hexDigestsMatch, hmacSha256Hex } from "@scarn/core/lib/hmac";

const SIGNATURE_VERSION = "v0";
const MAX_CLOCK_SKEW_SECONDS = 5 * 60;

export type SlackSignatureFailure =
  "missing_header" | "malformed" | "stale_timestamp" | "mismatch";

export type SlackSignatureCheck =
  { valid: true } | { valid: false; reason: SlackSignatureFailure };

/**
 * Checks Slack's request signature: `v0=` + hex HMAC-SHA256 of
 * `v0:{X-Slack-Request-Timestamp}:{raw body}`, keyed by the signing secret,
 * compared in constant time. A timestamp more than 5 minutes from `now` is
 * rejected, so a captured request can't be replayed later.
 */
export const verifySlackSignature = (input: {
  rawBody: string;
  timestampHeader: string | null;
  signatureHeader: string | null;
  signingSecret: string;
  now: Date;
}): SlackSignatureCheck => {
  const { timestampHeader, signatureHeader } = input;
  if (!timestampHeader || !signatureHeader) {
    return { valid: false, reason: "missing_header" };
  }
  const prefix = `${SIGNATURE_VERSION}=`;
  if (!/^\d+$/.test(timestampHeader) || !signatureHeader.startsWith(prefix)) {
    return { valid: false, reason: "malformed" };
  }
  const skewSeconds = Math.abs(
    input.now.getTime() / 1000 - Number(timestampHeader),
  );
  if (skewSeconds > MAX_CLOCK_SKEW_SECONDS) {
    return { valid: false, reason: "stale_timestamp" };
  }
  const expected = hmacSha256Hex(
    input.signingSecret,
    `${SIGNATURE_VERSION}:${timestampHeader}:${input.rawBody}`,
  );
  return hexDigestsMatch(signatureHeader.slice(prefix.length), expected)
    ? { valid: true }
    : { valid: false, reason: "mismatch" };
};

/** Signs a body the way Slack does; for tests and local tooling. */
export const signSlackRequest = (input: {
  rawBody: string;
  timestamp: number;
  signingSecret: string;
}): string =>
  `${SIGNATURE_VERSION}=${hmacSha256Hex(
    input.signingSecret,
    `${SIGNATURE_VERSION}:${String(input.timestamp)}:${input.rawBody}`,
  )}`;
