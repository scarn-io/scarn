import { normalizeHttpBaseUrl } from "./http-urls";

/**
 * OAuth 2 settings of an HTTP connection (ADR 0040, plan decision 13), as
 * clients check them before saving: every URL public `https`, and no
 * authorization parameter the sign-in sets itself. The server checks the
 * same and more; this only catches mistakes before a request.
 */

/** The authorization request parameters the sign-in sets itself. */
export const HTTP_OAUTH_RESERVED_AUTHORIZE_PARAMS: readonly string[] = [
  "response_type",
  "client_id",
  "redirect_uri",
  "state",
  "code_challenge",
  "code_challenge_method",
  "resource",
  "scope",
];

/** The most extra authorization parameters a connection may set. */
export const HTTP_OAUTH_MAX_AUTHORIZE_PARAMS = 20;

/** Where the provider sends web sign-ins back to, under Scarn's API (`…/api`). */
export const HTTP_OAUTH_CALLBACK_PATH = "/oauth/mcp/callback";

/** The loopback redirect CLI sign-ins use; the provider must let its port vary. */
export const HTTP_OAUTH_LOOPBACK_REDIRECT_URI = "http://127.0.0.1/callback";

/** The redirect URI a provider must allow for web sign-ins, from Scarn's API base URL (ending in `/api`). */
export const httpOAuthCallbackUrl = (apiBaseUrl: string): string =>
  `${apiBaseUrl.replace(/\/+$/u, "")}${HTTP_OAUTH_CALLBACK_PATH}`;

export type HttpOAuthSettingsDraft = {
  readonly authorizationUrl: string;
  readonly tokenUrl: string;
  readonly revocationUrl?: string | undefined;
  readonly authorizeParams?: Readonly<Record<string, string>> | undefined;
};

/** Problems with OAuth settings' URLs and authorization parameters; empty when valid. */
export function httpOAuthProblems(
  oauth: HttpOAuthSettingsDraft,
  prefix = "oauth.",
): string[] {
  const urls: [string, string][] = [
    ["authorizationUrl", oauth.authorizationUrl],
    ["tokenUrl", oauth.tokenUrl],
    ...(oauth.revocationUrl === undefined
      ? []
      : [["revocationUrl", oauth.revocationUrl] as [string, string]]),
  ];
  const params = Object.keys(oauth.authorizeParams ?? {});
  const reserved = params.filter((name) =>
    HTTP_OAUTH_RESERVED_AUTHORIZE_PARAMS.includes(name.toLowerCase()),
  );
  return [
    ...urls
      .filter(([, url]) => normalizeHttpBaseUrl(url) === null)
      .map(
        ([name, url]) =>
          `${prefix}${name} "${url}" must be a public https URL with no query string, fragment or credentials`,
      ),
    ...(reserved.length > 0
      ? [
          `${prefix}authorizeParams can't set ${reserved.join(", ")}; the sign-in sets them itself`,
        ]
      : []),
    ...(params.length > HTTP_OAUTH_MAX_AUTHORIZE_PARAMS
      ? [
          `${prefix}authorizeParams takes at most ${String(HTTP_OAUTH_MAX_AUTHORIZE_PARAMS)} parameters`,
        ]
      : []),
  ];
}
