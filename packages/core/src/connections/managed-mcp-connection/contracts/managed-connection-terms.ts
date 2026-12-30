export const managedConnectionStateValues = [
  "disconnected",
  "connecting",
  "awaiting_confirmation",
  "ready",
  "ready_with_pending_reconnect",
  "reconnect_required",
] as const;

export type ManagedConnectionState =
  (typeof managedConnectionStateValues)[number];

/**
 * Why a connection is in its current state. A closed list, so nothing a
 * provider sends can end up in the row or an event.
 */
export const managedConnectionReasonCodeValues = [
  "attempt_expired",
  "candidate_expired",
  "candidate_cancelled",
  "refresh_failed",
  "grant_expired",
  "client_configuration",
  "secret_missing",
  "token_rejected",
  "connector_definition_changed",
] as const;

export type ManagedConnectionReasonCode =
  (typeof managedConnectionReasonCodeValues)[number];

/**
 * Why a run lost the authority its launch pinned. `operation_unknown` is
 * decided by the authority fence from leased operations, never by
 * `authorityLossReason`.
 */
export const managedAuthorityLossReasonValues = [
  "disconnected",
  "replaced",
  "reconnect_required",
  "operation_unknown",
] as const;

export type ManagedAuthorityLossReason =
  (typeof managedAuthorityLossReasonValues)[number];

export const managedRevocationOutcomeValues = [
  "accepted",
  "failed",
  "unconfirmed",
] as const;

export type ManagedRevocationOutcome =
  (typeof managedRevocationOutcomeValues)[number];

/**
 * The choice a connection made for each of its connector's options (option
 * name → choice), such as `{ site: "us5.datadoghq.com" }`. Empty for a
 * connection whose connector has no options, a custom connection, and every
 * row written before options existed.
 */
export type ManagedConnectionOptionChoices = Readonly<Record<string, string>>;

/** Safe failure codes an attempt can end with; never anything the provider sent. */
export const managedOAuthAttemptFailureCodeValues = [
  "provider_error",
  "access_denied",
  "invalid_callback",
  "exchange_failed",
  "exchange_unknown",
  "missing_refresh",
  "missing_expiry",
  "missing_identity",
  "client_configuration",
  "stale_generation",
  "permission_revoked",
] as const;

export type ManagedOAuthAttemptFailureCode =
  (typeof managedOAuthAttemptFailureCodeValues)[number];
