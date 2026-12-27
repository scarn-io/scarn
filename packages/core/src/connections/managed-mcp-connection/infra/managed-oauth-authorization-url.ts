import { createHash } from "node:crypto";
import { InvariantViolationError } from "@scarn/core/lib/errors";
import type { ManagedOAuthServerMetadata } from "../application/oauth-provider";
import { isReservedAuthorizationParam } from "../domain/managed-oauth-authorization-params";

export const pkceS256Challenge = (verifier: string): string =>
  createHash("sha256").update(verifier).digest("base64url");

export {
  RESERVED_AUTHORIZATION_PARAMS,
  isReservedAuthorizationParam,
} from "../domain/managed-oauth-authorization-params";

/**
 * The authorization request (RFC 6749 §4.1.1 with PKCE S256 and RFC 8707
 * `resource`) for `clientId` at `redirectUri`, against `metadata`'s
 * authorization endpoint. `authorizationParams` are a preset's extra
 * parameters (decision 11); naming one the flow sets throws.
 */
export const managedOAuthAuthorizationUrl = (input: {
  metadata: ManagedOAuthServerMetadata;
  clientId: string;
  redirectUri: string;
  state: string;
  pkceVerifier: string;
  scopes: readonly string[];
  /** Whether to send RFC 8707 `resource`; on unless turned off. */
  includeResource?: boolean;
  authorizationParams?: Readonly<Record<string, string>>;
}): string => {
  const extra = input.authorizationParams ?? {};
  const reserved = Object.keys(extra).filter(isReservedAuthorizationParam);
  if (reserved.length > 0) {
    throw new InvariantViolationError(
      `Authorization parameters can't override ${reserved.join(", ")}`,
    );
  }
  const url = new URL(input.metadata.authorizationEndpoint);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    state: input.state,
    code_challenge: pkceS256Challenge(input.pkceVerifier),
    code_challenge_method: "S256",
    ...(input.includeResource === false
      ? {}
      : { resource: input.metadata.resource }),
    ...(input.scopes.length > 0 ? { scope: input.scopes.join(" ") } : {}),
    ...extra,
  }).toString();
  return url.toString();
};
