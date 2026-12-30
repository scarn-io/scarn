/**
 * `Auth`: builders for a connector's sign-in methods (its `auth` entries).
 * Each returns the plain object `defineConnector` also accepts written out
 * by hand, after checking what can be checked without the connector: a
 * method's own fields, env names and header templates. Templates naming the
 * connector's options are checked by `defineConnector`.
 */
import {
  signInMethodProblems,
  type ApiKeyField,
  type ApiKeySignInMethod,
  type GitHubAppSignInMethod,
  type OAuthClient,
  type OAuthSignInMethod,
} from "./define-connector";
import { AuthoringError } from "../pipelines/errors";

export type OAuthOptions = {
  readonly label?: string;
  readonly scopes?: readonly string[];
  /** A supplied OAuth client, for a project connector. */
  readonly client?: OAuthClient;
};

export type ApiKeyOptions = {
  readonly label: string;
  readonly fields: Readonly<Record<string, ApiKeyField>>;
  /** Header name → template over the method's fields and the connector's options. */
  readonly headers: Readonly<Record<string, string>>;
};

export type GitHubAppOptions = {
  readonly label?: string;
};

function checked<T extends OAuthSignInMethod | ApiKeySignInMethod>(
  builder: string,
  method: T,
): T {
  const problems = signInMethodProblems(method, builder);
  if (problems.length > 0)
    throw new AuthoringError("CONNECTOR_AUTH_INVALID", problems.join("; "));
  return method;
}

export const Auth = {
  /** Sign in with OAuth. */
  oauth(options: OAuthOptions = {}): OAuthSignInMethod {
    return checked("Auth.oauth()", {
      type: "oauth",
      ...(options.label === undefined ? {} : { label: options.label }),
      ...(options.scopes === undefined ? {} : { scopes: [...options.scopes] }),
      ...(options.client === undefined
        ? {}
        : { client: { ...options.client } }),
    });
  },

  /** Sign in with keys a key connection points at project secrets, sent as headers. */
  apiKey(options: ApiKeyOptions): ApiKeySignInMethod {
    return checked("Auth.apiKey()", {
      type: "apiKey",
      label: options.label,
      fields: { ...options.fields },
      headers: { ...options.headers },
    });
  },

  /**
   * Sign in as the project's GitHub App installation. Only for an `Http.api`
   * backend on `https://api.github.com`, as the connector's only method.
   */
  githubApp(options: GitHubAppOptions = {}): GitHubAppSignInMethod {
    return {
      type: "githubApp",
      ...(options.label === undefined ? {} : { label: options.label }),
    };
  },
};
