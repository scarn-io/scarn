import { z } from "zod";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { ManagedOAuthAttemptFailureCode } from "../domain/managed-oauth-attempt-entity";
import {
  isHttpConnectionServer,
  type ManagedOAuthServer,
} from "../domain/managed-connection-server";
import { MANAGED_GRANT_RECONNECT_AFTER_DAYS } from "../domain/managed-oauth-grant-entity";
import type {
  ManagedGrantCredentials,
  ManagedGrantIdentity,
} from "../application/managed-grant-crypto";
import type { ManagedConnectionPreset } from "../application/managed-connection-preset";
import type {
  ManagedOAuthExchangeResult,
  ManagedOAuthRefreshResult,
  ManagedOAuthServerMetadata,
} from "../application/oauth-provider";

/** What reading a token response depends on: the server, its preset and the clock. */
export type TokenResponseContext = {
  server: ManagedOAuthServer;
  preset: ManagedConnectionPreset | null;
  timeProvider: TimeProvider;
};

const NO_IDENTITY: ManagedGrantIdentity = {
  userId: null,
  userName: null,
  workspaceId: null,
  workspaceName: null,
};

/** Only the standard fields Scarn uses; identity is read separately and anything else is ignored. */
const tokenResponseSchema = z.object({
  access_token: z.string().optional(),
  token_type: z.string().optional(),
  expires_in: z.unknown().optional(),
  refresh_token: z.string().optional(),
  scope: z.string().optional(),
});

const nonEmpty = (value: string | null | undefined): string | null =>
  value?.trim() ? value : null;

const expiresInSchema = z.number().positive();

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The scopes a token response's `scope` names. RFC 6749 separates them with
 * spaces; Slack uses commas on refresh, so both are accepted.
 */
export const parseGrantedScopes = (scope: string): string[] =>
  scope.split(/[\s,]+/u).filter(Boolean);

/**
 * A code exchange's token response as the grant it issues, or why it can't
 * be used. An HTTP connection's provider may leave out `expires_in` (the
 * token then lasts until the grant's reconnect limit) and `refresh_token`.
 */
export const parseTokenResponse = (
  context: TokenResponseContext,
  metadata: ManagedOAuthServerMetadata,
  body: string,
  requestedScopes: readonly string[],
): ManagedOAuthExchangeResult => {
  const fail = (failureCode: ManagedOAuthAttemptFailureCode) =>
    ({ status: "failed", failureCode }) as const;
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return fail("exchange_failed");
  }
  const parsed = tokenResponseSchema.safeParse(json);
  const parseIdentity = context.preset?.parseIdentity;
  const identity = parseIdentity ? parseIdentity(json) : NO_IDENTITY;
  if (!parsed.success || !identity) {
    return fail("exchange_failed");
  }
  const token = parsed.data;
  const accessToken = nonEmpty(token.access_token);
  if (!accessToken) {
    return fail("exchange_failed");
  }
  if (token.token_type?.toLowerCase() !== "bearer") {
    return fail("exchange_failed");
  }
  const lenient = isHttpConnectionServer(context.server);
  const expiry = expiresInSchema.safeParse(token.expires_in);
  if (!expiry.success && !(lenient && token.expires_in === undefined)) {
    return fail("missing_expiry");
  }
  const refreshToken = nonEmpty(token.refresh_token);
  if (!refreshToken && !lenient) {
    return fail("missing_refresh");
  }
  const grantedScopes =
    token.scope === undefined
      ? [...requestedScopes]
      : parseGrantedScopes(token.scope);
  if (parseIdentity && !identity.userId && !identity.workspaceId) {
    return fail("missing_identity");
  }

  const authorizedAt = context.timeProvider.now();
  return {
    status: "succeeded",
    issuer: metadata.issuer,
    resource: metadata.resource,
    credentials: {
      accessToken,
      tokenType: "bearer",
      accessExpiresAt: new Date(
        authorizedAt.getTime() +
          (expiry.success
            ? expiry.data * 1000
            : MANAGED_GRANT_RECONNECT_AFTER_DAYS * DAY_MS),
      ),
      refreshToken,
    },
    identity,
    grantedScopes,
    authorizedAt,
  };
};

/** A refresh's token response as the new credentials, keeping the refresh token when none is sent. */
export const parseRefreshResponse = (
  context: TokenResponseContext,
  body: string,
  previous: ManagedGrantCredentials,
): ManagedOAuthRefreshResult => {
  const unknown = { status: "unknown" } as const;
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return unknown;
  }
  const parsed = tokenResponseSchema.safeParse(json);
  if (!parsed.success) {
    return unknown;
  }
  const token = parsed.data;
  const accessToken = nonEmpty(token.access_token);
  if (!accessToken || token.token_type?.toLowerCase() !== "bearer") {
    return unknown;
  }
  const expiry = expiresInSchema.safeParse(token.expires_in);
  if (
    !expiry.success &&
    !(isHttpConnectionServer(context.server) && token.expires_in === undefined)
  ) {
    return unknown;
  }
  const now = context.timeProvider.now();
  return {
    status: "refreshed",
    credentials: {
      accessToken,
      tokenType: "bearer",
      accessExpiresAt: new Date(
        now.getTime() +
          (expiry.success
            ? expiry.data * 1000
            : MANAGED_GRANT_RECONNECT_AFTER_DAYS * DAY_MS),
      ),
      refreshToken: nonEmpty(token.refresh_token) ?? previous.refreshToken,
    },
  };
};
