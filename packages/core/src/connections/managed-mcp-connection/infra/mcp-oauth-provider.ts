import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { ManagedRevocationOutcome } from "../contracts/managed-connection-terms";
import type {
  ManagedOAuthAuthorizationRequest,
  ManagedOAuthExchangeRequest,
  ManagedOAuthExchangeResult,
  ManagedOAuthProvider,
  ManagedOAuthRefreshRequest,
  ManagedOAuthRefreshResult,
  ManagedOAuthRevokeRequest,
  ManagedOAuthServerMetadata,
} from "../application/oauth-provider";


import type {
  ManagedConnectionPreset,
  ManagedOAuthClientAuthMethod,
} from "../application/managed-connection-preset";
import type { ManagedConfidentialClients } from "../application/managed-confidential-clients";
import type { ManagedKeySecrets } from "../application/managed-key-secrets";
import {
  isHttpConnectionServer,
  type ManagedOAuthServer,
  type OAuthHttpConnectionServer,
} from "../domain/managed-connection-server";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { OutboundRequestError, type GuardedFetch } from "./guarded-fetch";
import { managedOAuthAuthorizationUrl } from "./managed-oauth-authorization-url";
import { fetchMcpOAuthMetadata } from "./mcp-oauth-metadata";
import { exchangeFailureOf, refreshFailureOf } from "./mcp-token-errors";
import {
  parseRefreshResponse,
  parseTokenResponse,
  type TokenResponseContext,
} from "./mcp-token-response";

export { parseGrantedScopes } from "./mcp-token-response";

export const MANAGED_OAUTH_DISCOVERY_CACHE_MS = 5 * 60 * 1000;

export type McpOAuthProviderOptions = {
  guardedFetch: GuardedFetch;
  timeProvider: TimeProvider;
  server: ManagedOAuthServer;
  /** The preset the connection was created from, or null for a custom server. */
  preset: ManagedConnectionPreset | null;
  /** Where a confidential server's client secret is read from, per request. */
  confidentialClients: ManagedConfidentialClients;
  /** Where an HTTP connection's client secret (a project secret) is read from, per request. */
  keySecrets?: ManagedKeySecrets | undefined;
};

/**
 * The metadata an HTTP connection's OAuth settings fix, with no discovery.
 * The issuer is the authorization URL's origin (what a callback's `iss`
 * names, if it sends one); the resource is the base URL, never sent.
 */
export const httpOAuthServerMetadata = (
  server: OAuthHttpConnectionServer,
): ManagedOAuthServerMetadata => {
  const oauth = server.definition.oauth;
  return {
    issuer: new URL(oauth.authorizationUrl).origin,
    resource: server.resource,
    authorizationEndpoint: oauth.authorizationUrl,
    tokenEndpoint: oauth.tokenUrl,
    revocationEndpoint: oauth.revocationUrl ?? null,
    registrationEndpoint: null,
    issParameterSupported: false,
    tokenEndpointAuthMethods: ["client_secret_basic"],
    scopesSupported: [...oauth.scopes],
  };
};

/** How a token or revocation request authenticates the client. */
type ClientAuthentication = {
  headers: Record<string, string>;
  fields: Record<string, string>;
};

/** Why a confidential client couldn't authenticate; nothing was sent. */
type ClientAuthenticationFailure = "not_configured" | "client_changed";

/** `value` as `application/x-www-form-urlencoded` encodes it (RFC 6749 §2.3.1). */
const formEncode = (value: string): string =>
  encodeURIComponent(value).replace(/%20/gu, "+");

const formBody = (fields: Record<string, string>): string =>
  new URLSearchParams(fields).toString();

const FORM_HEADERS = {
  "content-type": "application/x-www-form-urlencoded",
  accept: "application/json",
};

/**
 * One connection's MCP server as a managed OAuth provider, built from the
 * connection's stored server plus its preset, if any. Scarn is a public
 * client (PKCE S256, no secret), except on a `confidential` server, where
 * every token and revocation request also authenticates with the operator's
 * client secret (`client_secret_basic` or `client_secret_post`, plan decision
 * 12). The secret is read per request, sent only to the checked token and
 * revocation endpoints on the issuer's origin, and never logged or returned;
 * a grant whose client the operator has since replaced isn't sent at all.
 * The `client_id` sent is the attempt's or
 * the grant's, from the client registry when the attempt was opened, so a
 * grant keeps working on its own client after the registry moves on.
 * Discovery is cached in memory for at most five minutes; an
 * instance serves one `(resource, issuerOrigin)`, so the cache is keyed by it.
 */
export class McpOAuthProvider implements ManagedOAuthProvider {
  private readonly guardedFetch: GuardedFetch;
  private readonly timeProvider: TimeProvider;
  private readonly server: ManagedOAuthServer;
  private readonly preset: ManagedConnectionPreset | null;
  private readonly confidentialClients: ManagedConfidentialClients;
  private readonly keySecrets: ManagedKeySecrets | undefined;
  private cached: {
    metadata: Promise<ManagedOAuthServerMetadata>;
    expiresAt: number;
  } | null = null;

  constructor(options: McpOAuthProviderOptions) {
    this.guardedFetch = options.guardedFetch;
    this.timeProvider = options.timeProvider;
    this.server = options.server;
    this.preset = options.preset;
    this.confidentialClients = options.confidentialClients;
    this.keySecrets = options.keySecrets;
  }

  discover(): Promise<ManagedOAuthServerMetadata> {
    if (isHttpConnectionServer(this.server)) {
      return Promise.resolve(httpOAuthServerMetadata(this.server));
    }
    const now = this.timeProvider.now().getTime();
    if (this.cached && now < this.cached.expiresAt) {
      return this.cached.metadata;
    }
    const metadata = fetchMcpOAuthMetadata(this.guardedFetch, this.server, {
      requireIssParameter: this.preset?.requireIssParameter ?? false,
    });
    const entry = {
      metadata,
      expiresAt: now + MANAGED_OAUTH_DISCOVERY_CACHE_MS,
    };
    this.cached = entry;
    metadata.catch(() => {
      if (this.cached === entry) {
        this.cached = null;
      }
    });
    return metadata;
  }

  /**
   * The client ID and secret a request as `clientId` authenticates with, or
   * null for a public client: an HTTP connection's from its OAuth settings
   * and the project secret they name, a confidential server's from the
   * operator's clients.
   */
  private async clientSecretOf(
    projectId: UuidV7,
  ): Promise<
    { clientId: string; secret: string } | "public" | "not_configured"
  > {
    if (isHttpConnectionServer(this.server)) {
      const client = this.server.definition.oauth.client;
      const name = client.clientSecret.project;
      const values = await this.keySecrets?.readProjectSecretValues(projectId, [
        name,
      ]);
      const secret = values?.get(name);
      return secret === undefined
        ? "not_configured"
        : { clientId: client.clientId, secret };
    }
    if (this.server.clientRegistration !== "confidential") {
      return "public";
    }
    const credentials = await this.confidentialClients.credentialsFor(
      this.server.confidentialConnector,
    );
    return credentials === null
      ? "not_configured"
      : { clientId: credentials.clientId, secret: credentials.revealSecret() };
  }

  /**
   * The client authentication for a request as `clientId`: none for a public
   * client; for a confidential one (or an HTTP connection's client) its
   * secret, by `client_secret_basic` when the preset asks for it or the
   * server advertises it, else by `client_secret_post`.
   */
  private async clientAuthentication(
    metadata: ManagedOAuthServerMetadata,
    clientId: string,
    projectId: UuidV7,
  ): Promise<ClientAuthentication | ClientAuthenticationFailure> {
    const credentials = await this.clientSecretOf(projectId);
    if (credentials === "public") {
      return { headers: {}, fields: {} };
    }
    if (credentials === "not_configured") return "not_configured";
    if (credentials.clientId !== clientId) return "client_changed";
    const method: ManagedOAuthClientAuthMethod =
      this.preset?.tokenEndpointAuthMethod ??
      (metadata.tokenEndpointAuthMethods.includes("client_secret_basic")
        ? "client_secret_basic"
        : "client_secret_post");
    if (method === "client_secret_post") {
      return {
        headers: {},
        fields: { client_secret: credentials.secret },
      };
    }
    const basic = Buffer.from(
      `${formEncode(clientId)}:${formEncode(credentials.secret)}`,
    ).toString("base64");
    return { headers: { authorization: `Basic ${basic}` }, fields: {} };
  }

  private get tokenResponseContext(): TokenResponseContext {
    return {
      server: this.server,
      preset: this.preset,
      timeProvider: this.timeProvider,
    };
  }

  private get tokenErrors() {
    return isHttpConnectionServer(this.server)
      ? undefined
      : this.server.discovery?.tokenErrors;
  }

  /** RFC 8707 `resource`, sent to MCP servers only; a plain HTTP API's provider doesn't know it. */
  private resourceField(
    metadata: ManagedOAuthServerMetadata,
  ): Record<string, string> {
    return isHttpConnectionServer(this.server)
      ? {}
      : { resource: metadata.resource };
  }

  private get authorizationParams():
    Readonly<Record<string, string>> | undefined {
    return isHttpConnectionServer(this.server)
      ? this.server.definition.oauth.authorizeParams
      : this.preset?.authorizationParams;
  }

  requiresIssParameter(metadata: ManagedOAuthServerMetadata): boolean {
    return (
      metadata.issParameterSupported ||
      (this.preset?.requireIssParameter ?? false)
    );
  }

  async authorizationUrl({
    attempt,
    state,
    pkceVerifier,
  }: ManagedOAuthAuthorizationRequest): Promise<string> {
    return managedOAuthAuthorizationUrl({
      metadata: await this.discover(),
      clientId: attempt.clientId,
      redirectUri: attempt.redirectUri,
      state,
      pkceVerifier,
      scopes: attempt.requestedScopes,
      includeResource: !isHttpConnectionServer(this.server),
      ...(this.authorizationParams === undefined
        ? {}
        : { authorizationParams: this.authorizationParams }),
    });
  }

  async exchangeCode({
    attempt,
    code,
    pkceVerifier,
  }: ManagedOAuthExchangeRequest): Promise<ManagedOAuthExchangeResult> {
    let metadata: ManagedOAuthServerMetadata;
    try {
      metadata = await this.discover();
    } catch {
      return { status: "failed", failureCode: "provider_error" };
    }

    let auth: ClientAuthentication | ClientAuthenticationFailure;
    try {
      auth = await this.clientAuthentication(
        metadata,
        attempt.clientId,
        attempt.projectId,
      );
    } catch {
      return { status: "failed", failureCode: "client_configuration" };
    }
    if (typeof auth === "string") {
      return { status: "failed", failureCode: "client_configuration" };
    }

    let status: number;
    let body: string;
    try {
      const response = await this.guardedFetch.request(metadata.tokenEndpoint, {
        method: "POST",
        headers: { ...FORM_HEADERS, ...auth.headers },
        body: formBody({
          grant_type: "authorization_code",
          code,
          redirect_uri: attempt.redirectUri,
          client_id: attempt.clientId,
          ...auth.fields,
          code_verifier: pkceVerifier,
          ...this.resourceField(metadata),
        }),
      });
      status = response.status;
      body = await response.text();
    } catch (error) {
      return {
        status: "failed",
        failureCode:
          error instanceof OutboundRequestError && error.failure === "blocked"
            ? "exchange_failed"
            : "exchange_unknown",
      };
    }

    const failureCode = exchangeFailureOf(status, body, this.tokenErrors);
    if (failureCode !== null) {
      return { status: "failed", failureCode };
    }
    return parseTokenResponse(
      this.tokenResponseContext,
      metadata,
      body,
      attempt.requestedScopes,
    );
  }

  async refresh({
    grant,
    credentials,
  }: ManagedOAuthRefreshRequest): Promise<ManagedOAuthRefreshResult> {
    const refreshToken = credentials.refreshToken;
    if (refreshToken === null) {
      return { status: "rejected" };
    }
    let metadata: ManagedOAuthServerMetadata;
    try {
      metadata = await this.discover();
    } catch {
      return { status: "not_attempted" };
    }

    let auth: ClientAuthentication | ClientAuthenticationFailure;
    try {
      auth = await this.clientAuthentication(
        metadata,
        grant.clientId,
        grant.projectId,
      );
    } catch {
      return { status: "not_attempted" };
    }
    if (auth === "client_changed") {
      return { status: "client_rejected" };
    }
    if (auth === "not_configured") {
      return { status: "not_attempted" };
    }

    let status: number;
    let body: string;
    try {
      const response = await this.guardedFetch.request(metadata.tokenEndpoint, {
        method: "POST",
        headers: { ...FORM_HEADERS, ...auth.headers },
        body: formBody({
          grant_type: "refresh_token",
          refresh_token: refreshToken,
          client_id: grant.clientId,
          ...auth.fields,
          ...this.resourceField(metadata),
        }),
      });
      status = response.status;
      body = await response.text();
    } catch (error) {
      return error instanceof OutboundRequestError &&
        (error.failure === "blocked" || error.failure === "unreachable")
        ? { status: "not_attempted" }
        : { status: "unknown" };
    }

    return (
      refreshFailureOf(status, body, this.tokenErrors) ??
      parseRefreshResponse(this.tokenResponseContext, body, credentials)
    );
  }

  async revoke({
    grant,
    credentials,
  }: ManagedOAuthRevokeRequest): Promise<ManagedRevocationOutcome> {
    let metadata: ManagedOAuthServerMetadata;
    try {
      metadata = await this.discover();
    } catch {
      return "failed";
    }
    if (metadata.revocationEndpoint === null) {
      return "unconfirmed";
    }
    let auth: ClientAuthentication | ClientAuthenticationFailure;
    try {
      auth = await this.clientAuthentication(
        metadata,
        grant.clientId,
        grant.projectId,
      );
    } catch {
      return "failed";
    }
    if (typeof auth === "string") {
      return "failed";
    }
    try {
      const response = await this.guardedFetch.request(
        metadata.revocationEndpoint,
        {
          method: "POST",
          headers: { ...FORM_HEADERS, ...auth.headers },
          body: formBody({
            ...(credentials.refreshToken === null
              ? {
                  token: credentials.accessToken,
                  token_type_hint: "access_token",
                }
              : {
                  token: credentials.refreshToken,
                  token_type_hint: "refresh_token",
                }),
            client_id: grant.clientId,
            ...auth.fields,
          }),
        },
      );
      await response.discard();
      return response.status === 200 ? "accepted" : "failed";
    } catch (error) {
      return error instanceof OutboundRequestError &&
        error.failure === "blocked"
        ? "failed"
        : "unconfirmed";
    }
  }
}
