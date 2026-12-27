/** The authorization request parameters the flow sets, which a preset or HTTP connection can't add or override. */
export const RESERVED_AUTHORIZATION_PARAMS = [
  "response_type",
  "client_id",
  "redirect_uri",
  "state",
  "code_challenge",
  "code_challenge_method",
  "resource",
  "scope",
] as const;

/** Whether `name` is a parameter the authorization flow sets itself. */
export const isReservedAuthorizationParam = (name: string): boolean =>
  (RESERVED_AUTHORIZATION_PARAMS as readonly string[]).includes(name);
