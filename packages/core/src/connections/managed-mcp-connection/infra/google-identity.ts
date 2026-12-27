import { z } from "zod";
import type { ManagedGrantIdentity } from "../application/managed-grant-crypto";

const tokenResponseSchema = z.object({ id_token: z.string().nullish() });

/** The ID token claims we read (`sub`, `email`); other claims are ignored. */
const idTokenClaimsSchema = z.object({
  sub: z.string().nullish(),
  email: z.string().nullish(),
});

const NO_IDENTITY: ManagedGrantIdentity = {
  userId: null,
  userName: null,
  workspaceId: null,
  workspaceName: null,
};

const nonEmpty = (value: string | null | undefined): string | null =>
  value?.trim() ? value : null;

function decodeJwtPayload(jwt: string): unknown {
  const parts = jwt.split(".");
  if (parts.length !== 3 || !parts[1]) {
    return undefined;
  }
  try {
    return JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    return undefined;
  }
}

/**
 * Who signed in, read from the `id_token` on Google's raw token response:
 * `sub` is the user ID and `email` the display name. The signature is not
 * checked; that is allowed for an ID token received directly from the token
 * endpoint over TLS (OIDC Core §3.1.3.7). All fields are null when Google
 * sent no ID token; null overall when the ID token is malformed.
 */
export function parseGoogleIdentity(
  // eslint-disable-next-line local/no-unknown-parameter-type -- parses the raw token response
  tokenJson: unknown,
): ManagedGrantIdentity | null {
  const token = tokenResponseSchema.safeParse(tokenJson);
  if (!token.success) {
    return null;
  }
  const idToken = token.data.id_token;
  if (idToken === undefined || idToken === null) {
    return NO_IDENTITY;
  }
  const claims = idTokenClaimsSchema.safeParse(decodeJwtPayload(idToken));
  if (!claims.success) {
    return null;
  }
  return {
    ...NO_IDENTITY,
    userId: nonEmpty(claims.data.sub),
    userName: nonEmpty(claims.data.email),
  };
}
