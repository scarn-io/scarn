import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";

/** How long a signed install `state` is accepted (decision 7). */
export const SLACK_INSTALL_STATE_TTL_MS = 10 * 60 * 1000;

const SEPARATOR = ".";
const DOMAIN_TAG = "slack-install-state:v1";

/** What an install `state` carries through Slack's OAuth round trip. */
export type SlackInstallStateClaims = {
  actorId: string;
  projectId: string;
  /** A same-origin path to land on afterwards, checked when signed and again when used. */
  returnTo: string | null;
  /** Single use: the callback records it and refuses it a second time. */
  nonce: string;
  /** Expiry, epoch milliseconds. */
  exp: number;
};

export type SlackInstallStateFailure =
  "malformed" | "signature_mismatch" | "expired" | "invalid_payload";

export class SlackInstallStateError extends Error {
  constructor(public readonly reason: SlackInstallStateFailure) {
    super(`Slack install state rejected: ${reason}`);
    this.name = "SlackInstallStateError";
  }
}

const claimsSchema = z.strictObject({
  actorId: z.string().min(1),
  projectId: z.string().min(1),
  returnTo: z.string().nullable(),
  nonce: z.string().min(16),
  exp: z.number().int(),
});

const sign = (payload: string, secret: string): string =>
  createHmac("sha256", secret)
    .update(`${DOMAIN_TAG}${SEPARATOR}${payload}`)
    .digest("base64url");

export const signSlackInstallState = (
  input: Omit<SlackInstallStateClaims, "nonce" | "exp">,
  { secret, now }: { secret: string; now: Date },
): string => {
  const claims: SlackInstallStateClaims = {
    ...input,
    nonce: randomBytes(18).toString("base64url"),
    exp: now.getTime() + SLACK_INSTALL_STATE_TTL_MS,
  };
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return `${payload}${SEPARATOR}${sign(payload, secret)}`;
};

/**
 * The claims of a `state` this server signed that hasn't expired. Doesn't
 * check single use; the caller consumes `nonce`.
 */
export const verifySlackInstallState = (
  state: string,
  { secret, now }: { secret: string; now: Date },
): SlackInstallStateClaims => {
  const parts = state.split(SEPARATOR);
  const [payload, signature] = parts;
  if (parts.length !== 2 || !payload || !signature) {
    throw new SlackInstallStateError("malformed");
  }
  const expected = Buffer.from(sign(payload, secret));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    throw new SlackInstallStateError("signature_mismatch");
  }
  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.from(payload, "base64url").toString());
  } catch {
    throw new SlackInstallStateError("invalid_payload");
  }
  const parsed = claimsSchema.safeParse(raw);
  if (!parsed.success) {
    throw new SlackInstallStateError("invalid_payload");
  }
  if (now.getTime() > parsed.data.exp) {
    throw new SlackInstallStateError("expired");
  }
  return parsed.data;
};
